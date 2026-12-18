const mongoose = require('mongoose');

const systemSettingsSchema = new mongoose.Schema({
    timezone: { type: String, default: 'Asia/Kolkata' },
    dateFormat: { type: String, default: 'MM/DD/YYYY' },
    emailNotifications: { type: Boolean, default: true },
    weeklyProgresss: { type: Boolean, default: false },
    weeklyProgressDay: { type: Number, default: 4 }, // 0 = Sunday, 1 = Monday, 2 = Tuesday, 3 = Wednesday, 4 = Thursday, 5 = Friday, 6 = Saturday
    weeklyProgressTime: { type: String, default: '11:45' }, // e.g. "11:45"
    darkMode: { type: Boolean, default: false },
    twoFactor: { type: Boolean, default: false },
    rfiAutoNumber: { type: Boolean, default: true },
    activityLogging: { type: Boolean, default: true },
    moduleProjects: { type: Boolean, default: true },
    moduleRfi: { type: Boolean, default: true },
    moduleReports: { type: Boolean, default: true },
    logoPath: { type: String, default: '' },

    // Email / SMTP configuration
    emailEnabled: { type: Boolean, default: false },
    smtpHost: { type: String, default: '' },
    smtpPort: { type: Number, default: 587 },
    smtpUser: { type: String, default: '' },       // sender email address
    smtpPass: { type: String, default: '' },       // app password / SMTP password
    smtpFromName: { type: String, default: 'Steel Project' },

    // Recipient lists by role (array of email strings)
    superAdminEmails: { type: [String], default: [] },
    projectManagerEmails: { type: [String], default: [] },
    teamLeadEmails: { type: [String], default: [] },

    // Role-based access control matrix
    rolePermissions: {
        type: [{
            id: { type: String, required: true },
            name: { type: String, required: true },
            description: { type: String, default: '' },
            projects: { type: String, enum: ['Full', 'Editor', 'Viewer', 'None'], default: 'Full' },
            rfi: { type: String, enum: ['Full', 'Editor', 'Viewer', 'None'], default: 'Full' },
            drawings: { type: String, enum: ['Full', 'Editor', 'Viewer', 'None'], default: 'Full' },
        }],
        default: [
            { id: 'super_admin', name: 'Super Admin', description: 'Full system access — all modules', projects: 'Full', rfi: 'Full', drawings: 'Full' },
            { id: 'project_manager', name: 'Project Manager', description: 'Full system access — all modules', projects: 'Full', rfi: 'Full', drawings: 'Full' },
            { id: 'team_lead', name: 'Team Lead', description: 'Full system access — all modules', projects: 'Full', rfi: 'Full', drawings: 'Full' },
            { id: 'assistant_project_manager', name: 'Assistant Project Manager', description: 'Full system access — all modules', projects: 'Full', rfi: 'Full', drawings: 'Full' },
            { id: 'assistant_team_lead', name: 'Asst. Team Lead', description: 'Full system access — all modules', projects: 'Full', rfi: 'Full', drawings: 'Full' },
            { id: 'team_member', name: 'Team Member', description: 'Editor access — assigned projects only', projects: 'Editor', rfi: 'Editor', drawings: 'Editor' },
        ],
    },

    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' }
}, { timestamps: true });

module.exports = mongoose.model('SystemSettings', systemSettingsSchema);

