/**
 * master_comms.service.js
 *
 * All business logic for querying the MasterCall and MasterSms collections.
 * This is the only file that imports those models.
 *
 * No provider API calls happen here — this is purely a read layer
 * over your normalized master collections.
 */

import mongoose from 'mongoose';
import { MasterCall } from '../../../models/MasterCalls.model.js';
import { MasterSms  } from '../../../models/MasterSms.model.js';

const { Types } = mongoose;

// ─── Shared query builder ─────────────────────────────────────────────────────

/**
 * Builds a regex search condition that fans out across the text fields
 * relevant to communications records.
 */
function buildSearchCondition(search, extraFields = []) {
  if (!search || !search.trim()) return null;
  const rx = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const fields = [
    'contactNumber',
    'fromNumber',
    'toNumber',
    'agentName',
    ...extraFields,
  ];
  return { $or: fields.map((f) => ({ [f]: rx })) };
}

/**
 * Converts a date string (YYYY-MM-DD or ISO) to a Date object.
 * Returns undefined when the string is falsy so callers can safely
 * spread it into a $gte / $lte without adding undefined keys.
 */
function toDate(str) {
  if (!str) return undefined;
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

// ─── getMasterCalls ───────────────────────────────────────────────────────────

/**
 * @param {string|ObjectId} userId
 * @param {string}          organizationId
 * @param {object}          filters
 * @returns {{ data: object[], total: number, page: number, per_page: number }}
 */
export async function getMasterCalls(userId, organizationId, filters = {}) {
  const {
    provider,
    search,
    from_datetime,
    to_datetime,
    direction,
    status,
    agent_id,
    duration_from,
    duration_to,
    page     = 1,
    per_page = 25,
  } = filters;

  // ── Base tenancy filter ──────────────────────────────────────────────────
  const query = {
    userId:         new Types.ObjectId(userId),
    organizationId: new Types.ObjectId(organizationId),
  };

  // ── Provider ─────────────────────────────────────────────────────────────
  if (provider) query.provider = provider;

  // ── Direction / Status / Agent ────────────────────────────────────────────
  if (direction) query.direction = direction;
  if (status)    query.status    = status;
  if (agent_id)  query.agentId   = agent_id;

  // ── Date range on startTime ───────────────────────────────────────────────
  const fromDate = toDate(from_datetime);
  const toDate_  = toDate(to_datetime);
  if (fromDate || toDate_) {
    query.startTime = {};
    if (fromDate) query.startTime.$gte = fromDate;
    if (toDate_) {
      // Include the full end day by advancing to midnight of the next day
      const endOfDay = new Date(toDate_);
      endOfDay.setHours(23, 59, 59, 999);
      query.startTime.$lte = endOfDay;
    }
  }

  // ── Duration range ────────────────────────────────────────────────────────
  if (duration_from != null || duration_to != null) {
    query.duration = {};
    if (duration_from != null) query.duration.$gte = duration_from;
    if (duration_to   != null) query.duration.$lte = duration_to;
  }

  // ── Full-text search ──────────────────────────────────────────────────────
  const searchCond = buildSearchCondition(search);
  const finalQuery = searchCond ? { $and: [query, searchCond] } : query;

  // ── Execute ───────────────────────────────────────────────────────────────
  const skip = (page - 1) * per_page;

  const [data, total] = await Promise.all([
    MasterCall
      .find(finalQuery)
      .sort({ startTime: -1 })
      .skip(skip)
      .limit(per_page)
      // Populate the fan profile so the frontend gets name/id without extra calls
      .populate('fanProfileId', 'displayName email')
      .lean(),
    MasterCall.countDocuments(finalQuery),
  ]);

  return { data, total, page, per_page };
}

// ─── getMasterSms ─────────────────────────────────────────────────────────────

/**
 * @param {string|ObjectId} userId
 * @param {string}          organizationId
 * @param {object}          filters
 * @returns {{ data: object[], total: number, page: number, per_page: number }}
 */
export async function getMasterSms(userId, organizationId, filters = {}) {
  const {
    provider,
    search,
    from_datetime,
    to_datetime,
    direction,
    delivery_status,
    message_type,
    agent_id,
    page     = 1,
    per_page = 25,
  } = filters;

  // ── Base tenancy filter ──────────────────────────────────────────────────
  const query = {
    userId:         new Types.ObjectId(userId),
    organizationId: new Types.ObjectId(organizationId),
  };

  // ── Provider / Direction / Delivery / Type / Agent ───────────────────────
  if (provider)        query.provider        = provider;
  if (direction)       query.direction       = direction;
  if (delivery_status) query.deliveryStatus  = delivery_status;
  if (message_type)    query.messageType     = message_type;
  if (agent_id)        query.agentId         = agent_id;

  // ── Date range on sentAt ─────────────────────────────────────────────────
  const fromDate = toDate(from_datetime);
  const toDate_  = toDate(to_datetime);
  if (fromDate || toDate_) {
    query.sentAt = {};
    if (fromDate) query.sentAt.$gte = fromDate;
    if (toDate_) {
      const endOfDay = new Date(toDate_);
      endOfDay.setHours(23, 59, 59, 999);
      query.sentAt.$lte = endOfDay;
    }
  }

  // ── Full-text search (include messageBody for SMS) ────────────────────────
  const searchCond = buildSearchCondition(search, ['messageBody']);
  const finalQuery = searchCond ? { $and: [query, searchCond] } : query;

  const skip = (page - 1) * per_page;

  const [data, total] = await Promise.all([
    MasterSms
      .find(finalQuery)
      .sort({ sentAt: -1 })
      .skip(skip)
      .limit(per_page)
      .populate('fanProfileId', 'displayName email')
      .lean(),
    MasterSms.countDocuments(finalQuery),
  ]);

  return { data, total, page, per_page };
}

// ─── getMasterSummary ─────────────────────────────────────────────────────────

/**
 * Aggregates across both MasterCall and MasterSms to produce the
 * analytics panel data.
 *
 * @param {string|ObjectId} userId
 * @param {string}          organizationId
 * @param {object}          filters  { provider?, from_datetime?, to_datetime? }
 * @returns {object}  See controller JSDoc for response shape
 */
export async function getMasterSummary(userId, organizationId, filters = {}) {
  const { provider, from_datetime, to_datetime } = filters;

  const userOid = new Types.ObjectId(userId);
  const orgOid  = new Types.ObjectId(organizationId);

  // ── Shared date match ─────────────────────────────────────────────────────
  const fromDate = toDate(from_datetime);
  const toDateVal = toDate(to_datetime);

  function buildCallMatch(prov) {
    const m = { userId: userOid, organizationId: orgOid };
    if (prov)     m.provider  = prov;
    if (fromDate || toDateVal) {
      m.startTime = {};
      if (fromDate)   m.startTime.$gte = fromDate;
      if (toDateVal) {
        const endOfDay = new Date(toDateVal);
        endOfDay.setHours(23, 59, 59, 999);
        m.startTime.$lte = endOfDay;
      }
    }
    return m;
  }

  function buildSmsMatch(prov) {
    const m = { userId: userOid, organizationId: orgOid };
    if (prov)     m.provider = prov;
    if (fromDate || toDateVal) {
      m.sentAt = {};
      if (fromDate)   m.sentAt.$gte = fromDate;
      if (toDateVal) {
        const endOfDay = new Date(toDateVal);
        endOfDay.setHours(23, 59, 59, 999);
        m.sentAt.$lte = endOfDay;
      }
    }
    return m;
  }

  // ── Aggregation pipelines ─────────────────────────────────────────────────

  // Calls: totals + hour buckets + country + per-provider breakdown
  const callAgg = MasterCall.aggregate([
    { $match: buildCallMatch(provider) },
    {
      $group: {
        _id: null,
        totalCalls:     { $sum: 1 },
        missed:         { $sum: { $cond: [{ $eq: ['$status', 'missed'] }, 1, 0] } },
        inbound:        { $sum: { $cond: [{ $eq: ['$direction', 'inbound']  }, 1, 0] } },
        outbound:       { $sum: { $cond: [{ $eq: ['$direction', 'outbound'] }, 1, 0] } },
        // Collect all unique contact numbers for uniqueContacts count
        contactNumbers: { $addToSet: '$contactNumber' },
        // Array of { hour, provider } for post-processing
        hourProviderPairs: {
          $push: {
            hour:     { $hour: '$startTime' },
            provider: '$provider',
          },
        },
        // Array of country codes parsed from contactNumber prefix
        // (we derive country from the E.164 prefix in post-processing)
        numbers: { $push: '$contactNumber' },
      },
    },
  ]);

  // SMS: sent/received totals + per-provider breakdown
  const smsAgg = MasterSms.aggregate([
    { $match: buildSmsMatch(provider) },
    {
      $group: {
        _id: null,
        smsSent:     { $sum: { $cond: [{ $eq: ['$direction', 'outbound'] }, 1, 0] } },
        smsReceived: { $sum: { $cond: [{ $eq: ['$direction', 'inbound']  }, 1, 0] } },
        // Contact numbers from SMS side (union with calls for uniqueContacts)
        smsContactNumbers: { $addToSet: '$contactNumber' },
        // Per-provider SMS stats — collected as pairs for JS post-processing
        providerPairs: {
          $push: {
            provider:  '$provider',
            direction: '$direction',
          },
        },
      },
    },
  ]);

  // Per-provider call breakdown (only needed when ?provider is not set)
  // Run two targeted counts rather than a full group to keep it lightweight
  const [jcCallCount, twCallCount, jcMissed, twMissed] = provider
    ? [null, null, null, null]
    : await Promise.all([
        MasterCall.countDocuments({ ...buildCallMatch('justcall') }),
        MasterCall.countDocuments({ ...buildCallMatch('twilio') }),
        MasterCall.countDocuments({ ...buildCallMatch('justcall'), status: 'missed' }),
        MasterCall.countDocuments({ ...buildCallMatch('twilio'),   status: 'missed' }),
      ]);

  const [jcSmsSent, jcSmsRcvd, twSmsSent, twSmsRcvd] = provider
    ? [null, null, null, null]
    : await Promise.all([
        MasterSms.countDocuments({ ...buildSmsMatch('justcall'), direction: 'outbound' }),
        MasterSms.countDocuments({ ...buildSmsMatch('justcall'), direction: 'inbound'  }),
        MasterSms.countDocuments({ ...buildSmsMatch('twilio'),   direction: 'outbound' }),
        MasterSms.countDocuments({ ...buildSmsMatch('twilio'),   direction: 'inbound'  }),
      ]);

  // ── Await all at once ─────────────────────────────────────────────────────
  const [[callResult], [smsResult]] = await Promise.all([callAgg, smsAgg]);

  // ── callsByHour ───────────────────────────────────────────────────────────
  const callsByHour = Array(24).fill(0);
  (callResult?.hourProviderPairs || []).forEach(({ hour }) => {
    if (hour >= 0 && hour < 24) callsByHour[hour]++;
  });

  // ── callsByCountry (naïve E.164 prefix mapping) ───────────────────────────
  // For a production app, replace this with a proper libphonenumber lookup.
  const callsByCountry = {};
  const countryFromE164 = (num) => {
    if (!num) return 'Unknown';
    // Very common prefixes — extend as needed
    if (num.startsWith('+1'))   return 'US/CA';
    if (num.startsWith('+44'))  return 'UK';
    if (num.startsWith('+91'))  return 'India';
    if (num.startsWith('+61'))  return 'Australia';
    if (num.startsWith('+49'))  return 'Germany';
    if (num.startsWith('+33'))  return 'France';
    if (num.startsWith('+55'))  return 'Brazil';
    if (num.startsWith('+52'))  return 'Mexico';
    return 'Other';
  };
  (callResult?.numbers || []).forEach((num) => {
    const country = countryFromE164(num);
    callsByCountry[country] = (callsByCountry[country] || 0) + 1;
  });

  // ── uniqueContacts (union of call + sms contact numbers) ──────────────────
  const allContactNumbers = new Set([
    ...(callResult?.contactNumbers || []),
    ...(smsResult?.smsContactNumbers || []),
  ]);

  // ── Assemble response ─────────────────────────────────────────────────────
  return {
    totalCalls:     callResult?.totalCalls  || 0,
    missed:         callResult?.missed      || 0,
    inbound:        callResult?.inbound     || 0,
    outbound:       callResult?.outbound    || 0,
    smsSent:        smsResult?.smsSent      || 0,
    smsReceived:    smsResult?.smsReceived  || 0,
    uniqueContacts: allContactNumbers.size,
    callsByHour,
    callsByCountry,
    // Per-provider breakdown (null values when a ?provider= filter is active —
    // the frontend can hide the breakdown panel in that case)
    byProvider: provider ? null : {
      justcall: {
        totalCalls:  jcCallCount ?? 0,
        missed:      jcMissed    ?? 0,
        smsSent:     jcSmsSent   ?? 0,
        smsReceived: jcSmsRcvd   ?? 0,
      },
      twilio: {
        totalCalls:  twCallCount ?? 0,
        missed:      twMissed    ?? 0,
        smsSent:     twSmsSent   ?? 0,
        smsReceived: twSmsRcvd   ?? 0,
      },
    },
  };
}