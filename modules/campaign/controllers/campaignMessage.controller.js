import * as messageService from '../services/campaignMessage.service.js';

export const addMessage = async (req, res) => {
  try {
    const message = await messageService.addMessage({
      ...req.body,
      campaignId: req.params.campaignId,
    });
    res.status(201).json({ success: true, data: message });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

export const getMessagesByCampaign = async (req, res) => {
  try {
    const messages = await messageService.getMessagesByCampaign(req.params.campaignId);
    res.json({ success: true, data: messages });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const getMessageById = async (req, res) => {
  try {
    const message = await messageService.getMessageById(req.params.messageId);
    if (!message) return res.status(404).json({ success: false, message: 'Message not found' });
    res.json({ success: true, data: message });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const updateMessage = async (req, res) => {
  try {
    const message = await messageService.updateMessage(req.params.messageId, req.body);
    if (!message) return res.status(404).json({ success: false, message: 'Message not found' });
    res.json({ success: true, data: message });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

export const deleteMessage = async (req, res) => {
  try {
    const deleted = await messageService.deleteMessage(req.params.messageId);
    if (!deleted) return res.status(404).json({ success: false, message: 'Message not found' });
    res.json({ success: true, message: 'Message deleted' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const reorderMessages = async (req, res) => {
  try {
    const { orderedIds } = req.body; // array of messageIds
    await messageService.reorderMessages(req.params.campaignId, orderedIds);
    res.json({ success: true, message: 'Messages reordered' });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};
