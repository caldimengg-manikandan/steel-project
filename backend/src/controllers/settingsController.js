const SystemSettings = require('../models/SystemSettings');
const path = require('path');
const fs = require('fs');
const { logActivity } = require('../utils/logger');

const DEFAULT_ROLE_PERMISSIONS = [
    { id: 'super_admin', name: 'Super Admin', description: 'Full system access — all modules', projects: 'Full', rfi: 'Full', drawings: 'Full' },
    { id: 'project_manager', name: 'Project Manager', description: 'Full system access — all modules', projects: 'Full', rfi: 'Full', drawings: 'Full' },
    { id: 'team_lead', name: 'Team Lead', description: 'Full system access — all modules', projects: 'Full', rfi: 'Full', drawings: 'Full' },
    { id: 'assistant_project_manager', name: 'Assistant Project Manager', description: 'Full system access — all modules', projects: 'Full', rfi: 'Full', drawings: 'Full' },
    { id: 'assistant_team_lead', name: 'Asst. Team Lead', description: 'Full system access — all modules', projects: 'Full', rfi: 'Full', drawings: 'Full' },
    { id: 'team_member', name: 'Team Member', description: 'Editor access — assigned projects only', projects: 'Editor', rfi: 'Editor', drawings: 'Editor' },
];

/**
 * Get System Settings
 */
exports.getSettings = async (req, res) => {
    let settings = await SystemSettings.findOne();
    if (!settings) {
        settings = await SystemSettings.create({});
    }
    // Never expose SMTP password to frontend
    const safeSettings = settings.toObject();
    if (safeSettings.smtpPass) safeSettings.smtpPass = '••••••••';
    if (!Array.isArray(safeSettings.rolePermissions) || safeSettings.rolePermissions.length === 0) {
        safeSettings.rolePermissions = DEFAULT_ROLE_PERMISSIONS;
    }
    res.json(safeSettings);
};

/**
 * Update System Settings (excluding logo and email)
 */
exports.updateSettings = async (req, res) => {
    let settings = await SystemSettings.findOne();
    if (!settings) {
        settings = new SystemSettings();
    }

    const { 
        timezone, dateFormat, emailNotifications, weeklyProgresss, weeklyProgressDay, weeklyProgressTime, darkMode,
        twoFactor, rfiAutoNumber, activityLogging, moduleProjects, moduleRfi, moduleReports, rolePermissions
    } = req.body;

    if (timezone !== undefined) settings.timezone = timezone;
    if (dateFormat !== undefined) settings.dateFormat = dateFormat;
    if (emailNotifications !== undefined) settings.emailNotifications = emailNotifications;
    if (weeklyProgresss !== undefined) settings.weeklyProgresss = weeklyProgresss;
    if (weeklyProgressDay !== undefined) settings.weeklyProgressDay = weeklyProgressDay;
    if (weeklyProgressTime !== undefined) settings.weeklyProgressTime = weeklyProgressTime;
    if (darkMode !== undefined) settings.darkMode = darkMode;
    if (twoFactor !== undefined) settings.twoFactor = twoFactor;
    if (rfiAutoNumber !== undefined) settings.rfiAutoNumber = rfiAutoNumber;
    if (activityLogging !== undefined) settings.activityLogging = activityLogging;
    if (moduleProjects !== undefined) settings.moduleProjects = moduleProjects;
    if (moduleRfi !== undefined) settings.moduleRfi = moduleRfi;
    if (moduleReports !== undefined) settings.moduleReports = moduleReports;
    if (Array.isArray(rolePermissions)) settings.rolePermissions = rolePermissions;

    if (req.user && req.user._id) {
        settings.updatedBy = req.user._id;
    }
    await settings.save();
    
    // Trigger scheduler update
    try {
        const { initWeeklyProgressScheduler } = require('../services/schedulerService');
        initWeeklyProgressScheduler();
    } catch (err) {
        console.error('[Scheduler] Failed to reload scheduler:', err.message);
    }
    
    const username = req.principal?.displayName || req.principal?.username || req.user?.displayName || req.user?.username || 'Admin';
    // Construct descriptive event message based on what changed
    const changeList = [];
    if (darkMode !== undefined) changeList.push(`Theme: ${darkMode ? 'Dark' : 'Light'} Mode`);
    if (timezone !== undefined) changeList.push(`Timezone: ${timezone}`);
    if (dateFormat !== undefined) changeList.push(`Date Format: ${dateFormat}`);
    if (weeklyProgresss !== undefined) changeList.push(`Weekly Progress Report: ${weeklyProgresss ? 'Enabled' : 'Disabled'}`);
    if (weeklyProgressDay !== undefined || weeklyProgressTime !== undefined) {
        changeList.push(`Weekly Report Schedule: ${weeklyProgressDay || settings.weeklyProgressDay} at ${weeklyProgressTime || settings.weeklyProgressTime}`);
    }
    if (emailNotifications !== undefined) changeList.push(`Email Notifications: ${emailNotifications ? 'Enabled' : 'Disabled'}`);
    if (twoFactor !== undefined) changeList.push(`Two-Factor Auth: ${twoFactor ? 'Enabled' : 'Disabled'}`);
    if (activityLogging !== undefined) changeList.push(`Activity Logging: ${activityLogging ? 'Enabled' : 'Disabled'}`);
    if (moduleProjects !== undefined || moduleRfi !== undefined || moduleReports !== undefined) {
        changeList.push('Modules Access Updated');
    }
    if (Array.isArray(rolePermissions)) {
        changeList.push('Role-Based Access Control Updated');
    }

    const eventDesc = changeList.length > 0 ? changeList.join('; ') : 'General system preferences updated';
    await logActivity(username, 'Config', eventDesc);
    
    res.json(settings);
};

/**
 * Upload Logo
 */
exports.uploadLogo = async (req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
    }

    let settings = await SystemSettings.findOne();
    if (!settings) {
        settings = new SystemSettings();
    }

    const relativePath = `/uploads/system/${req.file.filename}`;
    
    if (settings.logoPath) {
        const oldFile = path.join(__dirname, '../../', settings.logoPath);
        if (fs.existsSync(oldFile)) {
            try { fs.unlinkSync(oldFile); } catch (e) { console.error('Failed to delete old logo:', e); }
        }
    }

    settings.logoPath = relativePath;
    await settings.save();

    const username = req.principal?.displayName || req.principal?.username || req.user?.displayName || req.user?.username || 'Admin';
    await logActivity(username, 'Config', 'Company logo updated');

    res.json({ message: 'Logo uploaded successfully', logoPath: relativePath });
};

/**
 * Update Email / SMTP Settings
 */
exports.updateEmailSettings = async (req, res) => {
    try {
        let settings = await SystemSettings.findOne();
        if (!settings) settings = new SystemSettings();

        const {
            emailEnabled, smtpHost, smtpPort, smtpUser, smtpPass, smtpFromName,
            superAdminEmails, projectManagerEmails, teamLeadEmails
        } = req.body;

        if (emailEnabled !== undefined) settings.emailEnabled = emailEnabled;
        if (smtpHost !== undefined) settings.smtpHost = smtpHost;
        if (smtpPort !== undefined) settings.smtpPort = Number(smtpPort);
        if (smtpUser !== undefined) settings.smtpUser = smtpUser;
        // Only update password if a real value (not masked) is provided
        if (smtpPass !== undefined && smtpPass !== '••••••••' && smtpPass !== '') {
            settings.smtpPass = smtpPass;
        }
        if (smtpFromName !== undefined) settings.smtpFromName = smtpFromName;
        if (superAdminEmails !== undefined) settings.superAdminEmails = superAdminEmails;
        if (projectManagerEmails !== undefined) settings.projectManagerEmails = projectManagerEmails;
        if (teamLeadEmails !== undefined) settings.teamLeadEmails = teamLeadEmails;

        if (req.user && req.user._id) {
            settings.updatedBy = req.user._id;
        }
        await settings.save();

        const username = req.principal?.displayName || req.principal?.username || req.user?.displayName || req.user?.username || 'Admin';
        await logActivity(username, 'Config', 'Email settings updated');

        const safeSettings = settings.toObject();
        if (safeSettings.smtpPass) safeSettings.smtpPass = '••••••••';
        res.json({ message: 'Email settings saved successfully', settings: safeSettings });
    } catch (err) {
        console.error('updateEmailSettings error:', err);
        res.status(500).json({ error: 'Failed to save email settings' });
    }
};

/**
 * Trigger Weekly Report Email Immediately
 */
exports.triggerWeeklyReport = async (req, res) => {
    try {
        const { sendProjectStatusEmail } = require('../services/schedulerService');
        const result = await sendProjectStatusEmail();
        if (result && result.success === false) {
            return res.status(400).json({ error: result.reason || 'Failed to send weekly report email.' });
        }
        res.json({ message: 'Weekly report email sent successfully!', result });
    } catch (err) {
        console.error('triggerWeeklyReport error:', err);
        res.status(500).json({ error: err.message || 'Failed to send weekly report email.' });
    }
};
