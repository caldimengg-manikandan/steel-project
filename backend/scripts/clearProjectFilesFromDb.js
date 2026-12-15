/**
 * Deletes all uploaded files/folders/extractions/transmittals/drawing logs/RFIs/CDRFIs
 * and GridFS blobs for a given project from MongoDB, while keeping the Project itself.
 *
 * Usage:
 *   node scripts/clearProjectFilesFromDb.js "2121 VIRGINIA AVENUE"                              # Dry-run
 *   node scripts/clearProjectFilesFromDb.js "2121 VIRGINIA AVENUE" --apply                      # Execute delete
 *   node scripts/clearProjectFilesFromDb.js --id 6adf1a910dfb639bcae04565 --db steel_dms --apply
 */
require('dotenv').config();
const mongoose = require('mongoose');

function getFlagValue(argv, flag) {
    const eq = argv.find(a => a.startsWith(`${flag}=`));
    if (eq) return eq.slice(flag.length + 1);
    const idx = argv.indexOf(flag);
    if (idx !== -1 && idx + 1 < argv.length && !argv[idx + 1].startsWith('--')) {
        return argv[idx + 1];
    }
    return null;
}

async function run() {
    const argv = process.argv.slice(2);
    const dbName = getFlagValue(argv, '--db');
    const idArg = getFlagValue(argv, '--id');
    const apply = argv.includes('--apply');

    // Positional project name (exclude flags and values consumed by --db / --id)
    const skipIndices = new Set();
    for (const flag of ['--db', '--id']) {
        const idx = argv.indexOf(flag);
        if (idx !== -1 && idx + 1 < argv.length && !argv[idx + 1].startsWith('--')) {
            skipIndices.add(idx + 1);
        }
    }
    const positional = argv.filter((a, i) => !a.startsWith('--') && !skipIndices.has(i));
    const projectNameArg = positional[0];

    if (!projectNameArg && !idArg) {
        console.error('Usage: node scripts/clearProjectFilesFromDb.js "<PROJECT NAME>" [--db <dbName>] [--id <projectId>] [--apply]');
        process.exit(1);
    }

    await mongoose.connect(process.env.MONGO_URI);
    const db = dbName ? mongoose.connection.client.db(dbName) : mongoose.connection.db;

    let proj;
    if (idArg) {
        if (!mongoose.Types.ObjectId.isValid(idArg)) {
            console.error(`Invalid project ID: "${idArg}"`);
            process.exit(1);
        }
        proj = await db.collection('projects').findOne({ _id: new mongoose.Types.ObjectId(idArg) });
    } else {
        const escapedArg = projectNameArg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        proj = await db.collection('projects').findOne({ name: new RegExp(`^${escapedArg}$`, 'i') });
    }

    if (!proj) {
        console.error(`Project not found in DB "${db.databaseName}": "${idArg || projectNameArg}"`);
        process.exit(1);
    }

    const projectName = proj.name;
    const escaped = projectName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pid = proj._id;
    const pidStr = pid.toString();
    const pathRegex = new RegExp(`^Projects/${escaped}(/|$)`, 'i');
    const altPathRegex = new RegExp(`^Projects/${projectName.replace(/ /g, '_').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(/|$)`, 'i');

    const idFilter = { $or: [{ projectId: pid }, { projectId: pidStr }] };
    const pathOrIdFilter = {
        $or: [
            { projectId: pid },
            { projectId: pidStr },
            { storageGatewayPath: pathRegex },
            { storageGatewayPath: altPathRegex },
        ],
    };

    const [
        drawings,
        exts,
        extsAlt,
        rfis,
        rfisAlt,
        cdrfis,
        cdrfisAlt,
        transmittals,
        drawingLogs,
        drawingLogsAlt,
        deletedPaths,
    ] = await Promise.all([
        db.collection('drawings').countDocuments(idFilter),
        db.collection('drawing_extractions').find(pathOrIdFilter).toArray(),
        db.collection('drawingextractions').find(pathOrIdFilter).toArray(),
        db.collection('rfiextractions').find(pathOrIdFilter).toArray(),
        db.collection('rfi_extractions').find(pathOrIdFilter).toArray(),
        db.collection('cdrfiextractions').find(pathOrIdFilter).toArray(),
        db.collection('cdrfi_extractions').find(pathOrIdFilter).toArray(),
        db.collection('transmittals').countDocuments(idFilter),
        db.collection('drawing_logs').countDocuments(idFilter),
        db.collection('drawinglogs').countDocuments(idFilter),
        db.collection('deletedstoragepaths').countDocuments({ $or: [{ path: pathRegex }, { path: altPathRegex }] }),
    ]);

    // Collect all GridFS file IDs linked to these extractions or matching path metadata
    const gfsIds = new Set();
    for (const d of [...exts, ...extsAlt, ...rfis, ...rfisAlt, ...cdrfis, ...cdrfisAlt]) {
        for (const k of ['gridFsFileId', 'fileId']) {
            if (d[k] && mongoose.Types.ObjectId.isValid(d[k])) gfsIds.add(String(d[k]));
        }
        for (const item of d.rfis || []) {
            if (item.responseAttachmentGridFsId && mongoose.Types.ObjectId.isValid(item.responseAttachmentGridFsId)) {
                gfsIds.add(String(item.responseAttachmentGridFsId));
            }
        }
    }

    const gfsByPath = await db.collection('uploads.files').find({
        $or: [
            { 'metadata.projectId': pid },
            { 'metadata.projectId': pidStr },
            { 'metadata.gridFsStoragePath': pathRegex },
            { 'metadata.gridFsStoragePath': altPathRegex },
            { 'metadata.storageGatewayPath': pathRegex },
            { 'metadata.storageGatewayPath': altPathRegex },
        ],
    }).project({ _id: 1 }).toArray();
    for (const f of gfsByPath) gfsIds.add(String(f._id));

    console.log(`\nDB: ${db.databaseName} | Project: ${proj.name} (${pidStr}) [${apply ? 'APPLY MODE' : 'DRY RUN'}]`);
    console.log(`  drawings:            ${drawings}`);
    console.log(`  drawing_extractions: ${exts.length + extsAlt.length}`);
    console.log(`  rfiextractions:      ${rfis.length + rfisAlt.length}`);
    console.log(`  cdrfiextractions:    ${cdrfis.length + cdrfisAlt.length}`);
    console.log(`  transmittals:        ${transmittals}`);
    console.log(`  drawing_logs:        ${drawingLogs + drawingLogsAlt}`);
    console.log(`  deletedstoragepaths: ${deletedPaths}`);
    console.log(`  GridFS files:        ${gfsIds.size}`);

    if (apply) {
        const gfsObjIds = [...gfsIds].map(id => new mongoose.Types.ObjectId(id));
        if (gfsObjIds.length > 0) {
            await db.collection('uploads.chunks').deleteMany({ files_id: { $in: gfsObjIds } });
            await db.collection('uploads.files').deleteMany({ _id: { $in: gfsObjIds } });
        }

        await Promise.all([
            db.collection('drawings').deleteMany(idFilter),
            db.collection('drawing_extractions').deleteMany(pathOrIdFilter),
            db.collection('drawingextractions').deleteMany(pathOrIdFilter),
            db.collection('rfiextractions').deleteMany(pathOrIdFilter),
            db.collection('rfi_extractions').deleteMany(pathOrIdFilter),
            db.collection('cdrfiextractions').deleteMany(pathOrIdFilter),
            db.collection('cdrfi_extractions').deleteMany(pathOrIdFilter),
            db.collection('transmittals').deleteMany(idFilter),
            db.collection('drawing_logs').deleteMany(idFilter),
            db.collection('drawinglogs').deleteMany(idFilter),
            db.collection('deletedstoragepaths').deleteMany({ $or: [{ path: pathRegex }, { path: altPathRegex }] }),
            db.collection('projects').updateOne({ _id: pid }, { $set: { drawingCount: 0, lastTransmittalNumber: 0, transmittalCount: 0 } }),
        ]);
        console.log('\n[ClearProjectFiles] All project files/folders/extractions/transmittals/logs deleted from DB.');
    } else {
        console.log('\nDry run complete. Re-run with --apply to delete.');
    }

    await mongoose.disconnect();
    process.exit(0);
}

run().catch(err => {
    console.error('[ClearProjectFiles] Error:', err);
    process.exit(1);
});
