/**
 * ============================================================
 * Chat Module: Chat Controller
 * ============================================================
 */
const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ChatMessage = require('../models/ChatMessage');
const User = require('../../models/User');
const Admin = require('../../models/Admin');
const { getSocketIO } = require('../socket/chatSocket');

// Simple in-memory rate limiter per user (max 15 messages per 5 seconds)
const userMessageRateMap = new Map();

function checkRateLimit(userId) {
    const now = Date.now();
    const timestamps = userMessageRateMap.get(userId) || [];
    const recent = timestamps.filter(t => now - t < 5000);
    if (recent.length >= 15) {
        return false;
    }
    recent.push(now);
    userMessageRateMap.set(userId, recent);
    return true;
}

// Basic HTML sanitization to prevent stored XSS
function sanitizeText(str) {
    if (!str || typeof str !== 'string') return '';
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

/**
 * Helper to fetch and resolve user details for participant IDs
 */
async function resolveParticipants(participantIds, adminId) {
    const pIds = participantIds.map(id => (typeof id === 'string' ? new mongoose.Types.ObjectId(id) : id));

    const [users, admins] = await Promise.all([
        User.find({ _id: { $in: pIds }, adminId }, 'username displayName email role division').lean(),
        Admin.find({ _id: { $in: pIds } }, 'username displayName email role').lean(),
    ]);

    const metaList = [];
    for (const u of users) {
        metaList.push({
            id: u._id,
            userModel: 'User',
            username: u.username,
            displayName: u.displayName || u.username,
            role: u.role || 'user',
            email: u.email || '',
        });
    }
    for (const a of admins) {
        metaList.push({
            id: a._id,
            userModel: 'Admin',
            username: a.username,
            displayName: a.displayName || a.username,
            role: 'admin',
            email: a.email || '',
        });
    }

    return metaList;
}

/**
 * List all conversations for the authenticated user
 * GET /api/chat/conversations
 */
exports.listConversations = async (req, res) => {
    const userId = req.principal.id;
    const adminId = req.principal.adminId;

    const conversations = await Conversation.find({
        adminId: new mongoose.Types.ObjectId(adminId),
        participants: new mongoose.Types.ObjectId(userId),
        hiddenFor: { $ne: new mongoose.Types.ObjectId(userId) },
    })
        .populate('lastMessage')
        .sort({ lastMessageAt: -1 })
        .lean();

    // Map unread count for current user
    const formatted = conversations.map(c => {
        const unreadMap = c.unreadCounts || {};
        const unread = unreadMap[userId] || 0;
        return {
            ...c,
            unreadCount: unread,
        };
    });

    res.json({ success: true, conversations: formatted });
};

/**
 * Create a new conversation (Direct or Group)
 * POST /api/chat/conversations
 */
exports.createConversation = async (req, res) => {
    const currentUserId = req.principal.id;
    const adminId = req.principal.adminId;
    const { type = 'direct', participantIds = [], name = '' } = req.body;

    if (!Array.isArray(participantIds) || participantIds.length === 0) {
        return res.status(400).json({ error: 'At least one participant is required.' });
    }

    // Always include current user as participant
    const uniqueIds = Array.from(new Set([currentUserId, ...participantIds]));

    if (type === 'direct') {
        if (uniqueIds.length !== 2) {
            return res.status(400).json({ error: 'Direct conversation must have exactly two participants.' });
        }

        // Check if direct conversation already exists between these two users
        const existing = await Conversation.findOne({
            type: 'direct',
            adminId: new mongoose.Types.ObjectId(adminId),
            participants: { $all: uniqueIds.map(id => new mongoose.Types.ObjectId(id)), $size: 2 },
        })
            .populate('lastMessage')
            .lean();

        if (existing) {
            if (Array.isArray(existing.hiddenFor) && existing.hiddenFor.some(id => id.toString() === currentUserId)) {
                await Conversation.updateOne(
                    { _id: existing._id },
                    { $pull: { hiddenFor: new mongoose.Types.ObjectId(currentUserId) } }
                );
            }
            const unread = (existing.unreadCounts || {})[currentUserId] || 0;
            return res.json({ success: true, conversation: { ...existing, unreadCount: unread } });
        }
    }

    if (type === 'group' && !name.trim()) {
        return res.status(400).json({ error: 'Group conversations require a name.' });
    }

    // Resolve participant metadata
    const participantMeta = await resolveParticipants(uniqueIds, adminId);
    if (participantMeta.length < uniqueIds.length) {
        // Some participants could not be found under this tenant
        // Still proceed with found participants if valid
    }

    const conversation = await Conversation.create({
        type,
        name: type === 'group' ? name.trim() : '',
        participants: uniqueIds.map(id => new mongoose.Types.ObjectId(id)),
        participantMeta,
        adminId: new mongoose.Types.ObjectId(adminId),
        createdBy: new mongoose.Types.ObjectId(currentUserId),
        lastMessageAt: new Date(),
        unreadCounts: {},
    });

    const populated = await Conversation.findById(conversation._id).lean();

    // Notify participants via socket
    try {
        const io = getSocketIO();
        if (io) {
            uniqueIds.forEach(pId => {
                io.to(`user:${pId}`).emit('conversation_created', populated);
            });
        }
    } catch (e) {
        console.error('[Chat] Failed to emit socket notification:', e.message);
    }

    res.status(201).json({ success: true, conversation: { ...populated, unreadCount: 0 } });
};

/**
 * Fetch paginated messages for a conversation
 * GET /api/chat/conversations/:id/messages
 */
exports.getMessages = async (req, res) => {
    const userId = req.principal.id;
    const conversationId = req.params.id;
    const limit = Math.min(parseInt(req.query.limit, 10) || 30, 100);
    const before = req.query.before; // ISO timestamp or messageId

    if (!mongoose.Types.ObjectId.isValid(conversationId)) {
        return res.status(400).json({ error: 'Invalid conversation ID' });
    }

    const conversation = await Conversation.findById(conversationId).lean();
    if (!conversation) {
        return res.status(404).json({ error: 'Conversation not found' });
    }

    // Verify caller is a participant
    const isParticipant = conversation.participants.some(p => p.toString() === userId);
    if (!isParticipant) {
        return res.status(403).json({ error: 'Access denied to this conversation.' });
    }

    if (conversation.type === 'group' && conversation.isDeletedGroup) {
        return res.status(403).json({ error: 'This group has been deleted. You can no longer send messages.' });
    }

    const query = { conversationId: new mongoose.Types.ObjectId(conversationId) };
    if (before) {
        if (mongoose.Types.ObjectId.isValid(before)) {
            const beforeMsg = await ChatMessage.findById(before).lean();
            if (beforeMsg) query.createdAt = { $lt: beforeMsg.createdAt };
        } else if (!isNaN(Date.parse(before))) {
            query.createdAt = { $lt: new Date(before) };
        }
    }

    const messages = await ChatMessage.find(query)
        .sort({ createdAt: -1 })
        .limit(limit + 1)
        .lean();

    const hasMore = messages.length > limit;
    const resultList = hasMore ? messages.slice(0, limit) : messages;

    // Return in ascending (chronological) order for chat stream
    resultList.reverse();

    res.json({
        success: true,
        messages: resultList,
        hasMore,
        oldestCursor: resultList.length > 0 ? resultList[0]._id : null,
    });
};

/**
 * Send a message
 * POST /api/chat/conversations/:id/messages
 */
exports.sendMessage = async (req, res) => {
    const userId = req.principal.id;
    const adminId = req.principal.adminId;
    const conversationId = req.params.id;
    const { content = '', attachments = [] } = req.body;

    if (!checkRateLimit(userId)) {
        return res.status(429).json({ error: 'Too many messages. Please slow down.' });
    }

    if (!mongoose.Types.ObjectId.isValid(conversationId)) {
        return res.status(400).json({ error: 'Invalid conversation ID' });
    }

    const conversation = await Conversation.findById(conversationId);
    if (!conversation) {
        return res.status(404).json({ error: 'Conversation not found' });
    }

    const isParticipant = conversation.participants.some(p => p.toString() === userId);
    if (!isParticipant) {
        return res.status(403).json({ error: 'Access denied to this conversation.' });
    }

    if (conversation.type === 'group' && conversation.isDeletedGroup) {
        return res.status(403).json({ error: 'This group has been deleted. You can no longer send messages.' });
    }

    if (!content.trim() && (!attachments || attachments.length === 0)) {
        return res.status(400).json({ error: 'Message cannot be empty.' });
    }

    const sanitizedContent = sanitizeText(content.trim());
    const senderName = req.principal.username || 'User';

    const message = await ChatMessage.create({
        conversationId: conversation._id,
        adminId: new mongoose.Types.ObjectId(adminId),
        senderId: new mongoose.Types.ObjectId(userId),
        senderModel: req.principal.role === 'admin' ? 'Admin' : 'User',
        senderName,
        content: sanitizedContent,
        attachments: Array.isArray(attachments) ? attachments : [],
        readBy: [{ userId: new mongoose.Types.ObjectId(userId), readAt: new Date() }],
        status: 'sent',
    });

    // Update conversation metadata and increment unread counts for all other participants
    const unreadMap = conversation.unreadCounts || new Map();
    conversation.participants.forEach(pId => {
        const pIdStr = pId.toString();
        if (pIdStr !== userId) {
            const currentCount = unreadMap.get(pIdStr) || 0;
            unreadMap.set(pIdStr, currentCount + 1);
        }
    });

    const preview = sanitizedContent || (attachments.length > 0 ? `📎 ${attachments[0].originalName || attachments[0].filename || 'Attachment'}` : '');
    conversation.lastMessage = message._id;
    conversation.lastMessagePreview = preview;
    conversation.lastMessageAt = message.createdAt;
    conversation.unreadCounts = unreadMap;
    conversation.hiddenFor = [];
    await conversation.save();

    const messageObj = message.toObject();

    // Persist in-app notifications for all other participants so they appear in Notification Bell
    try {
        const Notification = require('../../models/Notification');
        const recipientIds = conversation.participants.filter(pId => pId.toString() !== userId);
        if (recipientIds.length > 0) {
            const notifDocs = recipientIds.map(pId => ({
                user: pId,
                title: `New message from ${senderName}`,
                body: preview ? preview.slice(0, 140) : 'Sent you a message',
                type: 'activity',
                read: false,
            }));
            await Notification.insertMany(notifDocs);
        }
    } catch (notifErr) {
        console.warn('[Chat] Notification create warning:', notifErr.message);
    }

    // Broadcast message to conversation room and to participant user rooms
    try {
        const io = getSocketIO();
        if (io) {
            io.to(`conversation:${conversationId}`).emit('new_message', messageObj);

            conversation.participants.forEach(pId => {
                const pIdStr = pId.toString();
                if (pIdStr !== userId) {
                    io.to(`user:${pIdStr}`).emit('conversation_updated', {
                        conversationId: conversation._id,
                        lastMessage: messageObj,
                        unreadCount: unreadMap.get(pIdStr) || 1,
                    });
                    io.to(`user:${pIdStr}`).emit('new_notification', {
                        title: `New message from ${senderName}`,
                        body: preview ? preview.slice(0, 140) : 'Sent you a message',
                        type: 'activity',
                    });
                }
            });
        }
    } catch (e) {
        console.error('[Chat] Socket broadcast failed:', e.message);
    }

    res.status(201).json({ success: true, message: messageObj });
};

/**
 * Mark a conversation as read
 * PATCH /api/chat/conversations/:id/read
 */
exports.markAsRead = async (req, res) => {
    const userId = req.principal.id;
    const conversationId = req.params.id;

    if (!mongoose.Types.ObjectId.isValid(conversationId)) {
        return res.status(400).json({ error: 'Invalid conversation ID' });
    }

    const conversation = await Conversation.findById(conversationId);
    if (!conversation) {
        return res.status(404).json({ error: 'Conversation not found' });
    }

    if (conversation.unreadCounts) {
        conversation.unreadCounts.set(userId, 0);
        await conversation.save();
    }

    // Add current user to readBy of recent messages
    await ChatMessage.updateMany(
        {
            conversationId: conversation._id,
            'readBy.userId': { $ne: new mongoose.Types.ObjectId(userId) },
        },
        {
            $addToSet: {
                readBy: { userId: new mongoose.Types.ObjectId(userId), readAt: new Date() },
            },
            $set: { status: 'read' },
        }
    );

    try {
        const io = getSocketIO();
        if (io) {
            io.to(`conversation:${conversationId}`).emit('messages_read', {
                conversationId,
                readerId: userId,
            });
        }
    } catch (e) {
        console.error('[Chat] Socket read broadcast failed:', e.message);
    }

    res.json({ success: true, conversationId, unreadCount: 0 });
};

/**
 * Search users / colleagues in the same tenant to start a conversation with
 * GET /api/chat/users?q=...
 */
exports.searchUsers = async (req, res) => {
    const currentUserId = req.principal.id;
    const adminId = req.principal.adminId;
    const q = (req.query.q || '').trim();

    const regex = new RegExp(q, 'i');

    const userQuery = {
        adminId: new mongoose.Types.ObjectId(adminId),
        status: 'active',
        _id: { $ne: new mongoose.Types.ObjectId(currentUserId) },
    };

    if (q) {
        userQuery.$or = [
            { username: regex },
            { displayName: regex },
            { email: regex },
            { division: regex },
            { role: regex },
        ];
    }

    const users = await User.find(userQuery, 'username displayName email role division employeeId')
        .collation({ locale: 'en', strength: 2 })
        .sort({ displayName: 1, username: 1 })
        .limit(200)
        .lean();

    const results = users.map(u => ({
        id: u._id.toString(),
        username: u.username,
        displayName: u.displayName || u.username,
        email: u.email || '',
        role: u.role || 'user',
        division: u.division || '',
        employeeId: u.employeeId || '',
        userModel: 'User',
    }));

    // If caller is not an admin, include their Admin in the search results
    if (req.principal.role !== 'admin') {
        const admin = await Admin.findById(adminId, 'username displayName email role').lean();
        if (admin && admin._id.toString() !== currentUserId) {
            if (!q || admin.username.match(regex) || (admin.displayName && admin.displayName.match(regex))) {
                results.push({
                    id: admin._id.toString(),
                    username: admin.username,
                    displayName: admin.displayName || 'System Administrator',
                    email: admin.email || '',
                    role: 'admin',
                    division: 'Administration',
                    userModel: 'Admin',
                });
            }
        }
    }

    // Sort all results alphabetically from A to Z
    results.sort((a, b) => {
        const nameA = (a.displayName || a.username || '').trim().toLowerCase();
        const nameB = (b.displayName || b.username || '').trim().toLowerCase();
        return nameA.localeCompare(nameB, undefined, { sensitivity: 'base' });
    });

    res.json({ success: true, users: results });
};

/**
 * Upload an attachment
 * POST /api/chat/upload
 */
exports.uploadAttachment = async (req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded.' });
    }

    const file = req.file;
    const relativeUrl = `/chat/attachments/${file.filename}`;

    res.json({
        success: true,
        attachment: {
            filename: file.filename,
            originalName: file.originalname,
            url: relativeUrl,
            size: file.size,
            mimetype: file.mimetype,
        },
    });
};

/**
 * View / download a chat attachment directly
 * GET /api/chat/attachments/:filename
 */
exports.viewAttachment = (req, res) => {
    const path = require('path');
    const fs = require('fs');
    const filename = path.basename(req.params.filename);

    const possibleDirs = [
        path.resolve(__dirname, '../../../uploads/chat'),
        path.resolve(__dirname, '../../../../uploads/chat'),
        path.resolve(__dirname, '../../uploads/chat'),
        path.resolve(process.cwd(), 'uploads/chat'),
        path.resolve(process.cwd(), 'backend/uploads/chat'),
    ];
    if (process.env.UPLOADS_DIR) {
        possibleDirs.unshift(path.join(process.env.UPLOADS_DIR, 'chat'));
    }

    for (const dir of possibleDirs) {
        const fullPath = path.join(dir, filename);
        if (fs.existsSync(fullPath)) {
            return res.sendFile(fullPath);
        }
    }

    console.warn('[Chat] Attachment file not found on disk:', filename, 'Checked:', possibleDirs);
    return res.status(404).send('Attachment not found');
};

/**
 * Delete a message (real-time broadcast to all participants)
 * DELETE /api/chat/conversations/:id/messages/:messageId
 */
exports.deleteMessage = async (req, res) => {
    try {
        const userId = req.principal.id;
        const conversationId = req.params.id;
        const messageId = req.params.messageId;

        if (!mongoose.Types.ObjectId.isValid(conversationId) || !mongoose.Types.ObjectId.isValid(messageId)) {
            return res.status(400).json({ error: 'Invalid conversation or message ID' });
        }

        const conversation = await Conversation.findById(conversationId);
        if (!conversation) {
            return res.status(404).json({ error: 'Conversation not found' });
        }

        const isParticipant = conversation.participants.some(p => p.toString() === userId);
        if (!isParticipant) {
            return res.status(403).json({ error: 'Access denied to this conversation.' });
        }

        const message = await ChatMessage.findById(messageId);
        if (!message) {
            return res.status(404).json({ error: 'Message not found' });
        }

        // Permission: sender or admin
        const isSender = message.senderId.toString() === userId;
        const isAdmin = ['admin', 'superadmin', 'project_manager'].includes(req.principal.role);
        if (!isSender && !isAdmin) {
            return res.status(403).json({ error: 'You do not have permission to delete this message.' });
        }

        // Clean up attached disk files if any
        if (Array.isArray(message.attachments) && message.attachments.length > 0) {
            const path = require('path');
            const fs = require('fs');
            const chatUploadDir = path.join(__dirname, '../../../uploads/chat');
            for (const att of message.attachments) {
                if (att.url && att.url.startsWith('/uploads/chat/')) {
                    const targetPath = path.join(chatUploadDir, path.basename(att.url));
                    if (fs.existsSync(targetPath)) {
                        try { fs.unlinkSync(targetPath); } catch (_) {}
                    }
                }
            }
        }

        // Soft-delete the message so it shows "This message was deleted"
        message.isDeleted = true;
        message.deletedAt = new Date();
        message.deletedBy = new mongoose.Types.ObjectId(userId);
        message.content = 'This message was deleted';
        message.attachments = [];
        await message.save();

        const updatedLastMessage = message.toObject();
        const updatedPreview = 'This message was deleted';

        // If this deleted message was the lastMessage, update conversation lastMessagePreview
        if (conversation.lastMessage && conversation.lastMessage.toString() === messageId) {
            conversation.lastMessagePreview = updatedPreview;
            await conversation.save();
        }

        // Real-time Socket.IO Broadcast to everyone in conversation and user rooms
        try {
            const io = getSocketIO();
            if (io) {
                // 1. Broadcast message_deleted to active conversation room
                io.to(`conversation:${conversationId}`).emit('message_deleted', {
                    conversationId,
                    messageId,
                    isDeleted: true,
                    content: 'This message was deleted',
                });

                // 2. Broadcast to each participant's personal room
                conversation.participants.forEach(pId => {
                    const pIdStr = pId.toString();
                    io.to(`user:${pIdStr}`).emit('message_deleted', {
                        conversationId,
                        messageId,
                        isDeleted: true,
                        content: 'This message was deleted',
                    });
                    io.to(`user:${pIdStr}`).emit('conversation_updated', {
                        conversationId: conversation._id,
                        lastMessage: updatedLastMessage,
                        lastMessagePreview: updatedPreview,
                    });
                });
            }
        } catch (sErr) {
            console.error('[Chat] Socket delete broadcast error:', sErr.message);
        }

        res.json({ success: true, messageId, conversationId, message: updatedLastMessage });
    } catch (err) {
        console.error('[Chat] deleteMessage error:', err);
        res.status(500).json({ error: 'Failed to delete message.' });
    }
};

const GROUP_MANAGER_ROLES = ['admin', 'superadmin', 'project_manager', 'assistant_project_manager', 'team_lead', 'assistant_team_lead'];

function canManageGroup(conversation, userId, userRole) {
    if (!conversation || conversation.type !== 'group') return false;
    if (conversation.createdBy && conversation.createdBy.toString() === String(userId)) return true;
    return GROUP_MANAGER_ROLES.includes(String(userRole || '').toLowerCase());
}

/**
 * Delete a conversation (chat alone for current user, or group/team for everyone)
 * DELETE /api/chat/conversations/:id?mode=chat|group
 */
exports.deleteConversation = async (req, res) => {
    try {
        const userId = req.principal.id;
        const userRole = req.principal.role;
        const conversationId = req.params.id;
        const mode = (req.query.mode || req.body?.mode || 'chat').toLowerCase();

        if (!mongoose.Types.ObjectId.isValid(conversationId)) {
            return res.status(400).json({ error: 'Invalid conversation ID' });
        }

        const conversation = await Conversation.findById(conversationId);
        if (!conversation) {
            return res.status(404).json({ error: 'Conversation not found' });
        }

        const isParticipant = conversation.participants.some(p => p.toString() === userId);
        if (!isParticipant) {
            return res.status(403).json({ error: 'Access denied to this conversation.' });
        }

        if (mode === 'group') {
            if (conversation.type !== 'group') {
                return res.status(400).json({ error: 'Only group conversations can be deleted as a group.' });
            }
            if (!canManageGroup(conversation, userId, userRole)) {
                return res.status(403).json({ error: 'Only the group creator or a TL/PM/APM/Admin can delete this group for everyone.' });
            }

            conversation.isDeletedGroup = true;
            conversation.deletedGroupBy = new mongoose.Types.ObjectId(userId);
            conversation.deletedGroupAt = new Date();
            conversation.lastMessagePreview = 'This group was deleted';
            await conversation.save();

            try {
                const io = getSocketIO();
                if (io) {
                    conversation.participants.forEach(pId => {
                        io.to(`user:${pId.toString()}`).emit('conversation_group_deleted', {
                            conversationId: conversation._id.toString(),
                            isDeletedGroup: true,
                            deletedGroupAt: conversation.deletedGroupAt,
                            lastMessagePreview: conversation.lastMessagePreview,
                        });
                    });
                }
            } catch (sErr) {
                console.error('[Chat] Socket group delete emit error:', sErr.message);
            }

            return res.json({
                success: true,
                mode: 'group',
                conversationId: conversation._id.toString(),
                isDeletedGroup: true,
            });
        }

        // Default mode === 'chat': remove/hide this chat for the current user
        const userObjId = new mongoose.Types.ObjectId(userId);
        if (!conversation.hiddenFor.some(id => id.toString() === userId)) {
            conversation.hiddenFor.push(userObjId);
        }
        if (conversation.unreadCounts) {
            conversation.unreadCounts.set(userId, 0);
        }
        await conversation.save();

        return res.json({
            success: true,
            mode: 'chat',
            conversationId: conversation._id.toString(),
        });
    } catch (err) {
        console.error('[Chat] deleteConversation error:', err);
        res.status(500).json({ error: 'Failed to delete conversation.' });
    }
};

/**
 * Add or remove participants in an existing group conversation
 * PATCH /api/chat/conversations/:id/participants
 * Body: { addUserIds?: string[], removeUserIds?: string[] }
 */
exports.updateGroupParticipants = async (req, res) => {
    try {
        const userId = req.principal.id;
        const userRole = req.principal.role;
        const adminId = req.principal.adminId;
        const conversationId = req.params.id;
        const { addUserIds = [], removeUserIds = [] } = req.body || {};

        if (!mongoose.Types.ObjectId.isValid(conversationId)) {
            return res.status(400).json({ error: 'Invalid conversation ID' });
        }

        const conversation = await Conversation.findById(conversationId);
        if (!conversation) {
            return res.status(404).json({ error: 'Conversation not found' });
        }

        const isParticipant = conversation.participants.some(p => p.toString() === userId);
        if (!isParticipant) {
            return res.status(403).json({ error: 'Access denied to this conversation.' });
        }

        if (conversation.type !== 'group') {
            return res.status(400).json({ error: 'Participants can only be modified for group chats.' });
        }

        if (conversation.isDeletedGroup) {
            return res.status(403).json({ error: 'Cannot modify members of a deleted group.' });
        }

        if (!canManageGroup(conversation, userId, userRole)) {
            return res.status(403).json({ error: 'Only the group creator or a TL/PM/APM/Admin can manage group members.' });
        }

        const prevParticipantIds = conversation.participants.map(p => p.toString());

        if (Array.isArray(addUserIds) && addUserIds.length > 0) {
            const validAddIds = addUserIds.filter(id => mongoose.Types.ObjectId.isValid(id));
            const newMetas = await resolveParticipants(validAddIds, adminId);
            for (const meta of newMetas) {
                const mIdStr = meta.id.toString();
                if (!conversation.participants.some(p => p.toString() === mIdStr)) {
                    conversation.participants.push(meta.id);
                    conversation.participantMeta.push(meta);
                }
                // Ensure newly added user can see the conversation
                conversation.hiddenFor = (conversation.hiddenFor || []).filter(h => h.toString() !== mIdStr);
            }
        }

        if (Array.isArray(removeUserIds) && removeUserIds.length > 0) {
            const removeSet = new Set(removeUserIds.map(String));
            const remaining = conversation.participants.filter(p => !removeSet.has(p.toString()));
            if (remaining.length === 0) {
                return res.status(400).json({ error: 'Group must have at least one participant.' });
            }
            conversation.participants = remaining;
            conversation.participantMeta = (conversation.participantMeta || []).filter(m => !removeSet.has(m.id.toString()));
        }

        await conversation.save();
        const updatedConv = await Conversation.findById(conversation._id).populate('lastMessage').lean();

        try {
            const io = getSocketIO();
            if (io) {
                const allAffected = new Set([
                    ...prevParticipantIds,
                    ...conversation.participants.map(p => p.toString()),
                ]);
                allAffected.forEach(pId => {
                    const unread = (updatedConv.unreadCounts || {})[pId] || 0;
                    io.to(`user:${pId}`).emit('conversation_participants_updated', {
                        ...updatedConv,
                        unreadCount: unread,
                    });
                });
            }
        } catch (sErr) {
            console.error('[Chat] Socket participant update emit error:', sErr.message);
        }

        const myUnread = (updatedConv.unreadCounts || {})[userId] || 0;
        res.json({ success: true, conversation: { ...updatedConv, unreadCount: myUnread } });
    } catch (err) {
        console.error('[Chat] updateGroupParticipants error:', err);
        res.status(500).json({ error: 'Failed to update group members.' });
    }
};

