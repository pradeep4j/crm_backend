import { Router } from 'express';
import {
  createSegment,
  getAllSegments,
  getSegmentById,
  updateSegment,
  deleteSegment,
  evaluateSegment,
} from '../controllers/segment.controller.js';

const router = Router();

// POST   /segments
router.post('/', createSegment);

// GET    /segments
router.get('/', getAllSegments);

// GET    /segments/:id
router.get('/:id', getSegmentById);

// PATCH  /segments/:id
router.patch('/:id', updateSegment);

// DELETE /segments/:id
router.delete('/:id', deleteSegment);

// POST   /segments/:id/evaluate  — triggers rule evaluation and updates estimatedSize
router.post('/:id/evaluate', evaluateSegment);

export default router;
