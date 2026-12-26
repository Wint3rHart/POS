'use strict';

// A bill / invoice counts as "due soon" when its due date is today or up to DUE_SOON_DAYS days away.
// Past the date = overdue. Both show a red badge. Change with the DUE_SOON_DAYS environment variable.
const parsed = parseInt(process.env.DUE_SOON_DAYS, 10);
const DUE_SOON_DAYS = Number.isInteger(parsed) && parsed >= 0 && parsed <= 60 ? parsed : 3;

module.exports = { DUE_SOON_DAYS };
