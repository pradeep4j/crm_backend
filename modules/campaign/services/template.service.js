import Template from '../models/Template.js';

export const createTemplate = async (data) => {
  return Template.create(data);
};

export const getAllTemplates = async () => {
  return Template.find().sort({ createdAt: -1 }).lean();
};

export const getTemplateById = async (id) => {
  return Template.findById(id).lean();
};

export const updateTemplate = async (id, data) => {
  // Auto-increment version on update
  const current = await Template.findById(id);
  if (!current) return null;
  data.version = (current.version || 1) + 1;
  return Template.findByIdAndUpdate(id, data, { new: true, runValidators: true });
};

export const deleteTemplate = async (id) => {
  return Template.findByIdAndDelete(id);
};
