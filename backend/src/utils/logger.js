const ActivityLog = require('../models/ActivityLog');

/**
 * Normalizes an actor/user display string:
 * - Removes duplicate parentheticals like "K M ARAVINTH (K M ARAVINTH)" -> "K M ARAVINTH"
 * - Replaces empty / "Unknown" with "System"
 */
function formatActorName(actor) {
    let str = String(actor || '').trim();
    if (!str || str.toLowerCase() === 'unknown') return 'System';

    const parenMatch = str.match(/^(.+?)\s*\(([^)]+)\)$/);
    if (parenMatch) {
        const outer = parenMatch[1].trim();
        const inner = parenMatch[2].trim();
        if (outer.toLowerCase() === inner.toLowerCase()) {
            str = outer;
        }
    }
    return str;
}

function getActorFromReq(req) {
    const raw = req?.principal?.displayName || req?.principal?.username || req?.user?.displayName || req?.user?.username || 'System';
    return formatActorName(raw);
}

async function getProjectLabel(projectId) {
    if (!projectId) return '';
    try {
        const Project = require('../models/Project');
        const p = await Project.findById(projectId).select('name projectName').lean();
        const label = p?.name || p?.projectName || '';
        return label ? ` (Project: "${label}")` : '';
    } catch (_) {
        return '';
    }
}

/**
 * Utility to log system activity
 * 
 * @param {String} user - User identifier (username, email, or "System")
 * @param {String} module - The module where the event occurred (e.g., 'Config', 'Projects')
 * @param {String} event - Description of the event
 */
const logActivity = async (user, module, event) => {
    try {
        const SystemSettings = require('../models/SystemSettings');
        const settings = await SystemSettings.findOne().lean();
        
        // If activity logging is disabled, don't log
        if (settings && settings.activityLogging === false) {
            return;
        }

        const log = new ActivityLog({
            user: formatActorName(user),
            module,
            event
        });
        await log.save();
    } catch (error) {
        console.error('[Logger Error] Failed to save activity log:', error);
    }
};

module.exports = {
    logActivity,
    formatActorName,
    getActorFromReq,
    getProjectLabel
};
