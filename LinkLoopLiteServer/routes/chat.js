const express = require('express');
const xss = require('xss');
const auth = require('../middleware/auth');
const Message = require('../models/Message');
const CareCircle = require('../models/CareCircle');
const User = require('../models/User');
const { sendPushToUsersFiltered } = require('../jobs/pushNotifications');

const router = express.Router();

// Sanitize message text — strip all HTML tags
const sanitizeText = (text) => xss(text.trim(), { whiteList: {}, stripIgnoreTag: true });

// ============================================================
// Helper: Get all circle IDs where the user is owner OR member
// ============================================================
async function getUserCircleIds(userId) {
  const circles = await CareCircle.find({
    $or: [{ ownerId: userId }, { memberId: userId }],
    status: 'active'
  }).select('_id ownerId memberId');
  return circles;
}

// ============================================================
// Helper: Verify user belongs to this circle
// ============================================================
async function verifyCircleAccess(circleId, userId) {
  const circle = await CareCircle.findOne({
    _id: circleId,
    $or: [{ ownerId: userId }, { memberId: userId }],
    status: 'active'
  });
  return circle;
}

// @route   GET /api/chat/conversations
// @desc    Get all chat conversations (circles the user belongs to)
// @access  Private
router.get('/conversations', auth, async (req, res) => {
  try {
    const userId = req.user.userId;

    // Get all circles where user is owner or member
    const circles = await CareCircle.find({
      $or: [{ ownerId: userId }, { memberId: userId }],
      status: 'active'
    }).populate('ownerId', 'name profileEmoji avatar')
      .populate('memberId', 'name profileEmoji avatar');

    // For each circle, get the last CHAT message (not alerts/system) and unread count
    const conversations = await Promise.all(circles.map(async (circle) => {
      // Only show the last real chat message as preview (skip alerts, acknowledgments, system)
      const lastChatMessage = await Message.findOne({ circleId: circle._id, type: 'text' })
        .sort({ createdAt: -1 })
        .limit(1);

      // Determine the "other person" from the user's perspective
      const isOwner = circle.ownerId._id.toString() === userId;
      const otherPerson = isOwner
        ? { name: circle.memberId.name || circle.memberName, emoji: circle.memberId.profileEmoji || circle.memberEmoji, avatar: circle.memberId.avatar || null }
        : { name: circle.ownerId.name, emoji: circle.ownerId.profileEmoji || '👤', avatar: circle.ownerId.avatar || null };

      // Unread count: messages sent by the OTHER person since this user last read
      const lastReadField = isOwner ? 'ownerLastRead' : 'memberLastRead';
      const lastRead = circle[lastReadField];
      const unreadQuery = {
        circleId: circle._id,
        senderId: { $ne: userId },
        type: 'text',
      };
      if (lastRead) unreadQuery.createdAt = { $gt: lastRead };
      const unreadCount = await Message.countDocuments(unreadQuery);

      return {
        circleId: circle._id,
        otherPerson,
        relationship: circle.relationship,
        hasMessages: !!lastChatMessage,
        unreadCount,
        lastMessage: lastChatMessage ? {
          text: lastChatMessage.text,
          senderName: lastChatMessage.senderName,
          type: lastChatMessage.type,
          createdAt: lastChatMessage.createdAt
        } : null
      };
    }));

    // Only return conversations that have at least one real chat message
    const activeConversations = conversations.filter(c => c.hasMessages);

    // Sort by most recent message
    activeConversations.sort((a, b) => {
      const aTime = a.lastMessage?.createdAt || new Date(0);
      const bTime = b.lastMessage?.createdAt || new Date(0);
      return new Date(bTime) - new Date(aTime);
    });

    res.json(activeConversations);
  } catch (err) {
    console.error('Get conversations error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ============================================================
// GROUP CHAT — whole Care Circle together
// (Must be above /:circleId routes so Express doesn't match "group" as a circleId)
// ============================================================

// Helper: Verify user belongs to the warrior's circle (as owner or member)
async function verifyGroupAccess(ownerId, userId) {
  if (ownerId === userId) return true;
  const membership = await CareCircle.findOne({
    ownerId,
    memberId: userId,
    status: 'active'
  });
  return !!membership;
}

// @route   GET /api/chat/group/messages
router.get('/group/messages', auth, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { resolveViewingContext } = require('../middleware/viewingContext');
    const ctx = await resolveViewingContext(userId, req.query.viewAs);

    const groupOwnerId = ctx.targetUserId;
    if (!groupOwnerId) {
      return res.status(400).json({ message: 'No care circle group found' });
    }

    const { before, limit = 50 } = req.query;
    const query = { groupOwnerId };
    if (before) query.createdAt = { $lt: new Date(before) };

    const messages = await Message.find(query)
      .sort({ createdAt: -1 })
      .limit(parseInt(limit));

    res.json(messages.reverse());
  } catch (err) {
    console.error('Get group messages error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   POST /api/chat/group/messages
router.post('/group/messages', auth, async (req, res) => {
  try {
    const userId = req.user.userId;
    const user = await User.findById(userId).select('name profileEmoji role linkedOwnerId activeViewingId');
    const { resolveViewingContext } = require('../middleware/viewingContext');
    const ctx = await resolveViewingContext(userId, req.query.viewAs || req.body.viewAs);

    const groupOwnerId = ctx.targetUserId;
    if (!groupOwnerId) {
      return res.status(400).json({ message: 'No care circle group found' });
    }

    const hasAccess = await verifyGroupAccess(groupOwnerId, userId);
    if (!hasAccess) {
      return res.status(403).json({ message: 'You do not have access to this group' });
    }

    const { text, hubType = 'update' } = req.body;
    if (!text || !text.trim()) {
      return res.status(400).json({ message: 'Message text is required' });
    }

    const message = new Message({
      groupOwnerId,
      senderId: userId,
      senderName: user.name || 'Unknown',
      senderEmoji: user.profileEmoji || '👤',
      text: sanitizeText(text),
      type: 'text',
      hubType: ['update', 'checkin', 'available', 'celebration'].includes(hubType) ? hubType : 'update'
    });

    await message.save();

    // Push notification to all other group members (respects groupMessages pref)
    const groupCircles = await CareCircle.find({ ownerId: groupOwnerId, status: 'active' }).select('memberId');
    const allGroupIds = [groupOwnerId, ...groupCircles.map(c => c.memberId.toString())];
    const pushRecipients = [...new Set(allGroupIds)].filter(id => id !== userId);
    if (pushRecipients.length > 0) {
      const pushTitle = `👥 Group: ${user.name || 'Someone'}`;
      const pushBody = sanitizeText(text).length > 100 ? sanitizeText(text).slice(0, 100) + '…' : sanitizeText(text);
      sendPushToUsersFiltered(pushRecipients, pushTitle, pushBody, {
        type: 'groupMessage',
      }, 'groupMessages').catch(err => console.error('[Push] Group message error:', err));
    }

    res.status(201).json(message);
  } catch (err) {
    console.error('Send group message error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   POST /api/chat/group/messages/:messageId/react
// @desc    Toggle a persistent Circle Hub reaction
router.post('/group/messages/:messageId/react', auth, async (req, res) => {
  try {
    const userId = req.user.userId;
    const emoji = ['heart', 'support', 'thanks'].includes(req.body.emoji) ? req.body.emoji : null;
    if (!emoji) return res.status(400).json({ message: 'Invalid reaction' });

    const message = await Message.findOne({ _id: req.params.messageId, groupOwnerId: { $ne: null } });
    if (!message) return res.status(404).json({ message: 'Hub post not found' });
    if (!(await verifyGroupAccess(message.groupOwnerId, userId))) {
      return res.status(403).json({ message: 'You do not have access to this hub' });
    }

    const user = await User.findById(userId).select('name');
    const existing = message.reactions.findIndex(r => r.userId.toString() === userId && r.emoji === emoji);
    if (existing >= 0) message.reactions.splice(existing, 1);
    else message.reactions.push({ userId, userName: user?.name || 'Circle member', emoji });
    await message.save();
    res.json({ reactions: message.reactions });
  } catch (err) {
    console.error('Hub reaction error:', err);
    res.status(500).json({ message: 'Could not update reaction' });
  }
});

// @route   GET /api/chat/group/info
router.get('/group/info', auth, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { resolveViewingContext } = require('../middleware/viewingContext');
    const ctx = await resolveViewingContext(userId, req.query.viewAs);

    const groupOwnerId = ctx.targetUserId;
    if (!groupOwnerId) {
      return res.status(400).json({ message: 'No care circle group found' });
    }

    const owner = await User.findById(groupOwnerId).select('name profileEmoji avatar');
    const circles = await CareCircle.find({ ownerId: groupOwnerId, status: 'active' })
      .populate('memberId', 'name profileEmoji avatar');

    const members = [
      { id: owner._id, name: owner.name, emoji: owner.profileEmoji || '👤', avatar: owner.avatar || null, role: 'warrior' },
      ...circles
        .filter(c => c.memberId)
        .map(c => ({
          id: c.memberId._id,
          name: c.memberId.name || c.memberName,
          emoji: c.memberId.profileEmoji || c.memberEmoji || '👤',
          avatar: c.memberId.avatar || null,
          role: 'member',
          relationship: c.relationship,
        })),
    ];

    res.json({
      groupOwnerId,
      ownerName: owner.name,
      memberCount: members.length,
      members,
    });
  } catch (err) {
    console.error('Get group info error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ============================================================
// 1-ON-1 CHAT — per care circle relationship
// ============================================================

// @route   POST /api/chat/:circleId/read
// @desc    Mark all messages in a conversation as read (updates lastRead timestamp)
// @access  Private
router.post('/:circleId/read', auth, async (req, res) => {
  try {
    const circle = await verifyCircleAccess(req.params.circleId, req.user.userId);
    if (!circle) {
      return res.status(403).json({ message: 'You do not have access to this conversation' });
    }

    const isOwner = circle.ownerId.toString() === req.user.userId;
    const lastReadField = isOwner ? 'ownerLastRead' : 'memberLastRead';

    await CareCircle.findByIdAndUpdate(req.params.circleId, {
      [lastReadField]: new Date()
    });

    res.json({ success: true });
  } catch (err) {
    console.error('Mark read error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   GET /api/chat/:circleId/messages
// @desc    Get messages for a specific care circle chat
// @access  Private
router.get('/:circleId/messages', auth, async (req, res) => {
  try {
    const circle = await verifyCircleAccess(req.params.circleId, req.user.userId);
    if (!circle) {
      return res.status(403).json({ message: 'You do not have access to this conversation' });
    }

    const { before, limit = 50 } = req.query;
    const query = {
      circleId: req.params.circleId,
      type: { $ne: 'alert' },
    };
    if (before) query.createdAt = { $lt: new Date(before) };

    const messages = await Message.find(query)
      .sort({ createdAt: -1 })
      .limit(parseInt(limit));

    // Return in chronological order
    res.json(messages.reverse());
  } catch (err) {
    console.error('Get messages error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   POST /api/chat/:circleId/messages
// @desc    Send a message in a care circle chat
// @access  Private
router.post('/:circleId/messages', auth, async (req, res) => {
  try {
    const circle = await verifyCircleAccess(req.params.circleId, req.user.userId);
    if (!circle) {
      return res.status(403).json({ message: 'You do not have access to this conversation' });
    }

    const { text } = req.body;
    if (!text || !text.trim()) {
      return res.status(400).json({ message: 'Message text is required' });
    }

    const user = await User.findById(req.user.userId).select('name profileEmoji');

    const message = new Message({
      circleId: req.params.circleId,
      senderId: req.user.userId,
      senderName: user.name || 'Unknown',
      senderEmoji: user.profileEmoji || '👤',
      text: sanitizeText(text),
      type: 'text'
    });

    await message.save();

    // Push notification to the other person in the 1-on-1 chat (respects newMessages pref)
    const isOwner = circle.ownerId.toString() === req.user.userId;
    const recipientId = isOwner ? circle.memberId.toString() : circle.ownerId.toString();
    const pushTitle = `💬 ${user.name || 'Someone'}`;
    const pushBody = sanitizeText(text).length > 100 ? sanitizeText(text).slice(0, 100) + '…' : sanitizeText(text);
    sendPushToUsersFiltered([recipientId], pushTitle, pushBody, {
      type: 'newMessage',
      circleId: req.params.circleId,
    }, 'newMessages').catch(err => console.error('[Push] 1-on-1 message error:', err));

    res.status(201).json(message);
  } catch (err) {
    console.error('Send message error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
