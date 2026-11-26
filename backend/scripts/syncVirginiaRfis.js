require('dotenv').config();
const connectDB = require('../src/config/db');
const storageGateway = require('../src/utils/storageGateway');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

async function sync() {
    await connectDB();
    console.log('[Sync] MongoDB connected.');

    const rfis = await mongoose.connection.collection('rfiextractions').find({
        $or: [
            { projectId: '6aa8f75303d5243a16a9a8e4' },
            { projectId: '6adf1a910dfb639bcae04565' },
            { projectId: '6ace16ea737f04dfc95054be' }
        ]
    }).toArray();

    console.log(`[Sync] Found ${rfis.length} RFIs to sync to Windows drive.`);

    // Deduplicate by originalFileName
    const seen = new Set();
    const uniqueRfis = [];
    for (const r of rfis) {
        if (!seen.has(r.originalFileName)) {
            seen.add(r.originalFileName);
            uniqueRfis.push(r);
        }
    }
    console.log(`[Sync] Unique RFIs to sync: ${uniqueRfis.length}`);

    const targetFolder = 'Projects/2121 VIRGINIA AVENUE/RFIs';
    let synced = 0;
    let failed = 0;

    for (const r of uniqueRfis) {
        try {
            let buffer = null;

            // 1. Try local disk
            if (r.fileUrl) {
                const baseName = path.basename(r.fileUrl.replace(/\\/g, '/'));
                const candidates = [
                    path.join(__dirname, '../uploads/steel-dms-uploads', baseName),
                    path.join(__dirname, '../uploads', baseName),
                    path.isAbsolute(r.fileUrl) ? r.fileUrl : path.join(__dirname, '../', r.fileUrl)
                ];
                for (const cand of candidates) {
                    if (fs.existsSync(cand)) {
                        buffer = fs.readFileSync(cand);
                        break;
                    }
                }
            }

            // 2. Try GridFS
            if (!buffer && r.gridFsFileId) {
                try {
                    const { getBucket } = require('../src/utils/gridfs');
                    const bucket = getBucket();
                    if (bucket) {
                        const stream = bucket.openDownloadStream(new mongoose.Types.ObjectId(r.gridFsFileId));
                        buffer = await new Promise((resolve, reject) => {
                            const chunks = [];
                            stream.on('data', chunk => chunks.push(chunk));
                            stream.on('end', () => resolve(Buffer.concat(chunks)));
                            stream.on('error', reject);
                        });
                    }
                } catch (gfsErr) {
                    console.warn(`[Sync] GridFS read error for ${r.originalFileName}:`, gfsErr.message);
                }
            }

            if (buffer) {
                await storageGateway.uploadFile(targetFolder, r.originalFileName, buffer);
                console.log(`[Sync] OK: ${r.originalFileName}`);
                synced++;

                // Update storageGatewayPath in DB so it permanently links
                const newPath = `${targetFolder}/${r.originalFileName}`;
                await mongoose.connection.collection('rfiextractions').updateOne(
                    { _id: r._id },
                    { $set: { storageGatewayPath: newPath } }
                );
            } else {
                console.warn(`[Sync] No buffer available for: ${r.originalFileName}`);
                failed++;
            }
        } catch (err) {
            console.error(`[Sync] Error syncing ${r.originalFileName}:`, err.message);
            failed++;
        }
    }

    console.log(`\n========================================`);
    console.log(`[Sync] Result: ${synced} synced, ${failed} failed.`);
    console.log(`========================================`);
    process.exit(0);
}

sync().catch(err => {
    console.error('[Sync] Fatal error:', err);
    process.exit(1);
});
