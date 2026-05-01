import { Router } from 'express';
import {
  createTemplate,
  getAllTemplates,
  getTemplateById,
  updateTemplate,
  deleteTemplate,
} from '../controllers/template.controller.js';

const router = Router();

// POST   /templates
router.post('/', createTemplate);

// GET    /templates
router.get('/', getAllTemplates);

// GET    /templates/:id
router.get('/:id', getTemplateById);

// PATCH  /templates/:id
router.patch('/:id', updateTemplate);

// DELETE /templates/:id
router.delete('/:id', deleteTemplate);

export default router;
