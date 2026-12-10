require('dotenv').config();
const fs = require('fs');
const path = require('path');
const storageGateway = require('../src/utils/storageGateway');

const LOCAL_PROJECTS_DIR = path.join(__dirname, '../uploads/storage/Projects');

async function syncAllRfis() {
    const health = await storageGateway.validateRoot();
    if (!health.ok) {
        console.error('[SyncAllRfis] Storage Agent is not reachable:', health.error);
        process.exit(1);
    }

    if (!fs.existsSync(LOCAL_PROJECTS_DIR)) {
        console.error('[SyncAllRfis] Projects storage directory not found:', LOCAL_PROJECTS_DIR);
        process.exit(1);
    }

    const projectDirs = fs.readdirSync(LOCAL_PROJECTS_DIR, { withFileTypes: true })
        .filter(d => d.isDirectory())
        .map(d => d.name);

    let synced = 0;
    let failed = 0;

    for (const projectName of projectDirs) {
        for (const subFolder of ['RFIs', 'CDRFIs']) {
            const localSubDir = path.join(LOCAL_PROJECTS_DIR, projectName, subFolder);
            if (!fs.existsSync(localSubDir)) continue;

            const files = fs.readdirSync(localSubDir, { withFileTypes: true })
                .filter(f => f.isFile())
                .map(f => f.name);

            const targetDir = `Projects/${projectName}/${subFolder}`;
            for (const fileName of files) {
                try {
                    const buffer = fs.readFileSync(path.join(localSubDir, fileName));
                    await storageGateway.uploadFile(targetDir, fileName, buffer);
                    console.log(`[SyncAllRfis] OK: ${targetDir}/${fileName}`);
                    synced++;
                } catch (err) {
                    console.error(`[SyncAllRfis] FAILED: ${targetDir}/${fileName} ->`, err.message);
                    failed++;
                }
            }
        }
    }

    console.log(`\n[SyncAllRfis] Done: ${synced} synced, ${failed} failed.`);
    process.exit(failed > 0 ? 1 : 0);
}

syncAllRfis().catch(err => {
    console.error('[SyncAllRfis] Fatal error:', err);
    process.exit(1);
});
