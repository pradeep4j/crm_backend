import Segment from '../models/Segment.js';

export const createSegment = async (data) => {
  return Segment.create(data);
};

export const getAllSegments = async () => {
  return Segment.find().sort({ createdAt: -1 }).lean();
};

export const getSegmentById = async (id) => {
  return Segment.findById(id).lean();
};

export const updateSegment = async (id, data) => {
  return Segment.findByIdAndUpdate(id, data, { new: true, runValidators: true });
};

export const deleteSegment = async (id) => {
  return Segment.findByIdAndDelete(id);
};

export const evaluateSegment = async (id) => {
  // Stub: in production this would run the rules against FanProfile collection
  // and return a count + update estimatedSize + lastEvaluatedAt
  const segment = await Segment.findById(id);
  if (!segment) return null;

  const estimatedSize = 0; // TODO: run rules engine against FanProfile
  segment.estimatedSize = estimatedSize;
  segment.lastEvaluatedAt = new Date();
  await segment.save();

  return segment;
};
