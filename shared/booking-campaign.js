/**
 * OpenTable campaign tracking (`ot_campaign`) for events and pop-up kitchens.
 * Lowercase letters and digits only (e.g. "chez-pickle" -> "chezpickle").
 */
export function normalizeBookingCampaign(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

/**
 * Resolve the campaign tag for a series: its own editable `bookingCampaign`
 * in ops when set, falling back to its normalized slug (`seriesId`).
 */
export function bookingCampaignFor({ bookingCampaign, slug, seriesId } = {}) {
  return (
    normalizeBookingCampaign(bookingCampaign) ||
    normalizeBookingCampaign(slug || seriesId)
  );
}
