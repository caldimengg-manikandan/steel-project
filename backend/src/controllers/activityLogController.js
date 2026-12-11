const ActivityLog = require('../models/ActivityLog');
const { formatActorName } = require('../utils/logger');

exports.getLogs = async (req, res) => {
    try {
        const limit = req.query.limit !== undefined ? parseInt(req.query.limit, 10) : 5000;
        const skip = parseInt(req.query.skip, 10) || 0;

        let query = ActivityLog.find().sort({ timestamp: -1 }).skip(skip);
        if (limit > 0) {
            query = query.limit(limit);
        }

        const [rawLogs, total] = await Promise.all([
            query.lean(),
            ActivityLog.countDocuments()
        ]);

        const logs = rawLogs.map(l => ({
            ...l,
            user: formatActorName(l.user)
        }));

        res.json({
            logs,
            total,
            limit,
            skip
        });
    } catch (error) {
        console.error('[Activity Log Controller] getLogs error:', error);
        res.status(500).json({ error: 'Failed to fetch activity logs' });
    }
};
