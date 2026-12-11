const express = require('express');
const router = express.Router();
const { verifyToken } = require('../middleware/auth');
const drawingLogController = require('../controllers/drawingLogController');

router.use(verifyToken);

// Fetch all projects that have extractions (scoped by buildProjectQueryForUser inside controller)
router.get('/projects', drawingLogController.getProjectsWithDrawings);

// Fetch drawing log for a project
router.get('/:projectId', drawingLogController.getDrawingLog);

// Download drawing log as excel
router.get('/:projectId/download', drawingLogController.downloadDrawingLogExcel);

module.exports = router;
