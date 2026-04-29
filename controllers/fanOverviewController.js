import { getFanOverview } from '../services/fanOverviewServices/fanOverviewServices.js';
import { catchAsync }     from './fanController.js'; // reuse shared wrapper

/**
 * GET /organizers/:organizerId/fans/overview
 *
 * Optional query param:
 *   ?bustCache=true   → forces a fresh aggregation (useful for admin refresh)
 */
export const getOverview = catchAsync(async (req, res) => {
  const { organizerId } = req.params;
  const bustCache = req.query.bustCache === 'true';

  const overview = await getFanOverview(organizerId, { bustCache });

  // Surface cache status in header so the client/infra can observe it
  res.setHeader('X-Cache', bustCache ? 'MISS' : 'HIT-OR-MISS');

  res.json({ overview });
});