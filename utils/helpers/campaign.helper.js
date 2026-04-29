/**
 * Converts the flat AudienceFilter shape into a Mongoose query object.
 * All filter values arrive as strings ('true' / '' / a state name).
 *
 * @param {string} organizationId
 * @param {{ location?, eventsAttended?, vipPurchase?, recurringUsers? }} filters
 */
export function buildFanFilterQuery(organizationId, filters = {}) {
  const query = {
    organizationId,
    deletedAt: null,
    consent: { $ne: null },              // basic guard — adjust to your opt-in field
    $or: [
      { phone:  { $exists: true, $ne: '' } },
      { phones: { $exists: true, $not: { $size: 0 } } },
    ],
  };

  if (filters.location) {
    // location is an array of { city, state, country } subdocs
    query['location.state'] = filters.location;
  }

  if (filters.eventsAttended === 'true') {
    query.hasAttended = true;
  }

  if (filters.vipPurchase === 'true') {
    query.vip = true;
  }

  if (filters.recurringUsers === 'true') {
    query['metrics.totalOrders'] = { $gte: 2 };
  }

  return query;
}