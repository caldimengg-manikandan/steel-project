/**
 * ============================================================
 * Project Model
 * ============================================================
 * A Project always belongs to ONE Admin (createdByAdminId).
 * Assignments are sub-documents; each assignment references a
 * User who MUST belong to the same admin (enforced in controller).
 */
const mongoose = require('mongoose');

// ── Assignment sub-document ────────────────────────────────
const assignmentSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        username: {
            type: String,
            required: true,
        },
        permission: {
            type: String,
            enum: ['viewer', 'editor', 'admin'],
            default: 'viewer',
        },
        assignedAt: {
            type: Date,
            default: Date.now,
        },
    },
    { _id: false }
);

// ── Project schema ─────────────────────────────────────────
const projectSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: [true, 'Project name is required'],
            trim: true,
            maxlength: 120,
        },

        clientName: {
            type: String,
            required: [true, 'Client name is required'],
            trim: true,
            maxlength: 120,
        },

        clientId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Client',
            default: null,
        },

        contactPerson: {
            type: {
                name: String,
                email: { type: String, match: [/(^$|^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$)/, 'Invalid email format'] },
                phone: { type: String, match: [/(^$|^[0-9+\-()\s.]{7,25}$)/, 'Please enter a valid contact number (e.g., 1-443-996-0514)'] },
                designation: String
            },
            default: null
        },

        clientContactPersons: {
            type: [{
                name: String,
                email: String,
                phone: String,
                designation: String
            }],
            default: []
        },

        caldimProjectManager: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null
        },

        caldimProjectManagerName: {
            type: String,
            default: ''
        },

        caldimAssistantProjectManager: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null
        },

        caldimAssistantProjectManagerName: {
            type: String,
            default: ''
        },

        caldimTeamLead: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null
        },

        caldimTeamLeadName: {
            type: String,
            default: ''
        },

        teamId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Team',
            default: null
        },

        teamName: {
            type: String,
            default: ''
        },

        description: {
            type: String,
            default: '',
            maxlength: 1000,
        },

        status: {
            type: String,
            enum: ['in_progress', 'on_hold', 'completed', 'archived'],
            default: 'in_progress',
        },

        location: {
            type: String,
            enum: ['Chennai', 'Hosur', ''],
            default: '',
        },

        // ── Multi-Tenant Key ──────────────────────────────────
        /**
         * createdByAdminId: The Admin who owns this project.
         * ALL project queries filter by this field.
         * IMMUTABLE — a project cannot be transferred between admins.
         */
        createdByAdminId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Admin',
            required: [true, 'createdByAdminId is required'],
            immutable: true,
            index: true,
        },

        createdByUserId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null,
            index: true,
        },

        createdByUsername: {
            type: String,
            default: '',
            trim: true,
        },

        creationDate: {
            type: String,
            default: null,
        },

        // ── User Assignments ──────────────────────────────────
        assignments: {
            type: [assignmentSchema],
            default: [],
        },

        drawingCount: {
            type: Number,
            default: 0,
            min: 0,
        },

        approximateDrawingsCount: {
            type: Number,
            default: 0,
            min: 0,
        },

        // ── Project Year ──────────────────────────────────────
        year: {
            type: Number,
            default: new Date().getFullYear(),
            min: 2000,
            max: 2100,
        },

        financialYear: {
            type: String,
            default: '',
        },

        projectStartDate: {
            type: String,
            default: null,
        },

        projectCode: {
            type: String,
            default: '',
        },

        division: {
            type: String,
            default: '',
        },

        projectManager: {
            type: String,
            default: '',
        },

        // ── Starting Transmittal Number ───────────────────────
        // Only meaningful when year <= 2026.
        // The transmittalCount will be pre-seeded to (startingTransmittalNumber - 1)
        // so the first auto-reserved number = startingTransmittalNumber.
        startingTransmittalNumber: {
            type: Number,
            default: 1,
            min: 1,
        },

        // ── Historical / Last Transmittal Tracking ─────────────
        lastTransmittalNumber: {
            type: Number,
            default: 0,
            min: 0,
        },
        historicalTransmittalsPending: {
            type: Boolean,
            default: false,
        },
        historicalBackfillCompleted: {
            type: Boolean,
            default: false,
        },

        // ── Transmittal Counter ────────────────────────────────
        // Auto-incremented each time a transmittal is downloaded.
        // Scoped per-project so each project starts from #01.
        transmittalCount: {
            type: Number,
            default: 0,
            min: 0,
        },
        // ── Tracking Mode ─────────────────────────────────
        trackingMode: {
            type: String,
            enum: ['sow', 'seq'],
            default: 'sow'
        },

        // ── Sequence Progress (Legacy / Top-level if trackingMode = seq) ─────────────────────────────────
        sequences: {
            type: [{
                name: { type: String, required: true },
                status: { type: String, enum: ['Completed', 'Not Completed'], default: 'Not Completed' },
                deadline: { type: Date },
                approvalDate: { type: Date, default: null },
                fabricationDate: { type: Date, default: null },
                bfaDate: { type: Date, default: null },
                remarks: { type: String, default: '' }
            }],
            default: []
        },

        // ── Scope of Work (SOW) ──────────────────────────────
        scopeOfWork: {
            type: [{
                name: { type: String, required: true },
                percentage: { type: Number, default: 0 },
                approval: { type: Number, default: 0 },
                fabrication: { type: Number, default: 0 },
                status: { type: String, default: 'Yet to Start' },
                approvalDate: { type: Date, default: null },
                fabricationDate: { type: Date, default: null },
                bfaDate: { type: Date, default: null },
                deadline: { type: Date, default: null },
                remarks: { type: String, default: '' },
                sequences: {
                    type: [{
                        name: { type: String, required: true },
                        status: { type: String, enum: ['Completed', 'Not Completed'], default: 'Not Completed' },
                        deadline: { type: Date },
                        approvalDate: { type: Date, default: null },
                        fabricationDate: { type: Date, default: null },
                        bfaDate: { type: Date, default: null },
                        remarks: { type: String, default: '' }
                    }],
                    default: []
                }
            }],
            default: []
        },

        // ── Additional Scope of Work (SOW) ──────────────────────
        additionalScopeOfWork: {
            type: [{
                name: { type: String, required: true },
                percentage: { type: Number, default: 0 },
                approval: { type: Number, default: 0 },
                fabrication: { type: Number, default: 0 },
                status: { type: String, default: 'Yet to Start' },
                approvalDate: { type: Date, default: null },
                fabricationDate: { type: Date, default: null },
                bfaDate: { type: Date, default: null },
                deadline: { type: Date, default: null },
                remarks: { type: String, default: '' },
                sequences: {
                    type: [{
                        name: { type: String, required: true },
                        status: { type: String, enum: ['Completed', 'Not Completed'], default: 'Not Completed' },
                        deadline: { type: Date },
                        approvalDate: { type: Date, default: null },
                        fabricationDate: { type: Date, default: null },
                        bfaDate: { type: Date, default: null },
                        remarks: { type: String, default: '' }
                    }],
                    default: []
                }
            }],
            default: []
        },

        // ── Connection Design ─────────────────────────────────
        connectionDesignVendor: {
            type: String,
            default: '',
        },
        connectionDesignContact: {
            type: String,
            default: '',
            match: [/(^$|^[0-9+\-()\s.]{7,25}$)/, 'Please enter a valid contact number (e.g., 1-443-996-0514)']
        },
        connectionDesignEmail: {
            type: String,
            default: '',
            match: [/(^$|^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$)/, 'Invalid email format']
        },
    },
    {
        timestamps: true,
        collection: 'projects',
        toJSON: {
            virtuals: true,
            transform: function(doc, ret) {
                ret.id = ret._id.toString();
                return ret;
            }
        },
        toObject: {
            virtuals: true,
            transform: function(doc, ret) {
                ret.id = ret._id.toString();
                return ret;
            }
        }
    }
);

/* ── Indexes ──────────────────────────────────────────────── */

// Fast scoped project list per admin
projectSchema.index({ createdByAdminId: 1, status: 1 });
projectSchema.index({ createdByAdminId: 1, createdAt: -1 });

// Fast user → projects lookup for "my assigned projects"
projectSchema.index({ 'assignments.userId': 1 });

module.exports = mongoose.model('Project', projectSchema);
