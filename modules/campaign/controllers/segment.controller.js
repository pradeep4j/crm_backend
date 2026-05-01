import * as segmentService from '../services/segment.service.js';

export const createSegment = async (req, res) => {
  try {
    const segment = await segmentService.createSegment(req.body);
    res.status(201).json({ success: true, data: segment });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

export const getAllSegments = async (req, res) => {
  try {
    const segments = await segmentService.getAllSegments();
    res.json({ success: true, data: segments });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const getSegmentById = async (req, res) => {
  try {
    const segment = await segmentService.getSegmentById(req.params.id);
    if (!segment) return res.status(404).json({ success: false, message: 'Segment not found' });
    res.json({ success: true, data: segment });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const updateSegment = async (req, res) => {
  try {
    const segment = await segmentService.updateSegment(req.params.id, req.body);
    if (!segment) return res.status(404).json({ success: false, message: 'Segment not found' });
    res.json({ success: true, data: segment });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

export const deleteSegment = async (req, res) => {
  try {
    const deleted = await segmentService.deleteSegment(req.params.id);
    if (!deleted) return res.status(404).json({ success: false, message: 'Segment not found' });
    res.json({ success: true, message: 'Segment deleted' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const evaluateSegment = async (req, res) => {
  try {
    const segment = await segmentService.evaluateSegment(req.params.id);
    if (!segment) return res.status(404).json({ success: false, message: 'Segment not found' });
    res.json({ success: true, data: segment });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};
