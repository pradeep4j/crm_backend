import * as dashboardService from '../services/DashboardServices/dashboardServices.js';

/**
 * Parses and validates optional query filters shared across all dashboard endpoints.
 *
 * Accepted query params:
 *   tags       - comma-separated string  e.g. "vip,early-bird"
 *   dateFrom   - ISO date string         e.g. "2024-01-01"
 *   dateTo     - ISO date string         e.g. "2024-12-31"
 *   location   - city name string        e.g. "London"
 *
 * Returns a clean filters object — only includes keys that were actually provided.
 */
const parseFilters = (query) => {
  const filters = {};

  if (query.tags) {
    filters.tags = query.tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
  }

  if (query.dateFrom || query.dateTo) {
    filters.dateRange = {};
    if (query.dateFrom) filters.dateRange.from = new Date(query.dateFrom);
    if (query.dateTo)   filters.dateRange.to   = new Date(query.dateTo);
  }

  if (query.location) {
    filters.location = query.location.trim();
  }

  return filters;
};

/**
 * GET /api/dashboard/:organizationId/overview
 * Audience overview: fan counts, sources, demographics
 */
export const getAudienceOverview = async (req, res) => {
  try {
    const { organizationId } = req.params;
    const filters = parseFilters(req.query);
    const data = await dashboardService.fetchAudienceOverview(organizationId, filters);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    console.error('[Dashboard] getAudienceOverview error:', err);
    return res.status(500).json({ success: false, message: 'Failed to load audience overview' });
  }
};

/**
 * GET /api/dashboard/:organizationId/revenue
 * Revenue metrics: total, recent, LTV, per-event, top spenders
 */
export const getRevenueOverview = async (req, res) => {
  try {
    const { organizationId } = req.params;
    const filters = parseFilters(req.query);
    const data = await dashboardService.fetchRevenueOverview(organizationId, filters);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    console.error('[Dashboard] getRevenueOverview error:', err);
    return res.status(500).json({ success: false, message: 'Failed to load revenue overview' });
  }
};

/**
 * GET /api/dashboard/:organizationId/tickets
 * Ticket & attendance stats: sold, paid, checked-in, no-shows, refunds
 */
export const getTicketStats = async (req, res) => {
  try {
    const { organizationId } = req.params;
    const filters = parseFilters(req.query);
    const data = await dashboardService.fetchTicketStats(organizationId, filters);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    console.error('[Dashboard] getTicketStats error:', err);
    return res.status(500).json({ success: false, message: 'Failed to load ticket stats' });
  }
};

/**
 * GET /api/dashboard/:organizationId/activity
 * Fan purchase behaviour: repeat buyers, one-timers, inactive fans
 */
export const getFanActivity = async (req, res) => {
  try {
    const { organizationId } = req.params;
    const filters = parseFilters(req.query);
    const data = await dashboardService.fetchFanActivityFromTickets(organizationId, filters);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    console.error('[Dashboard] getFanActivity error:', err);
    return res.status(500).json({ success: false, message: 'Failed to load fan activity' });
  }
};

/**
 * GET /api/dashboard/:organizationId/segmentation
 * Segments: high spenders, repeat customers, inactive, new fans
 */
export const getSegmentation = async (req, res) => {
  try {
    const { organizationId } = req.params;
    const filters = parseFilters(req.query);
    const data = await dashboardService.fetchSegmentation(organizationId, filters);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    console.error('[Dashboard] getSegmentation error:', err);
    return res.status(500).json({ success: false, message: 'Failed to load segmentation' });
  }
};

/**
 * GET /api/dashboard/:organizationId/marketing
 * Marketing reach: email/SMS opt-in rates, reachable audience
 */
export const getMarketingReach = async (req, res) => {
  try {
    const { organizationId } = req.params;
    const filters = parseFilters(req.query);
    const data = await dashboardService.fetchMarketingReach(organizationId, filters);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    console.error('[Dashboard] getMarketingReach error:', err);
    return res.status(500).json({ success: false, message: 'Failed to load marketing reach' });
  }
};