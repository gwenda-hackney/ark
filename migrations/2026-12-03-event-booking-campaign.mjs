/**
 * Set each event and pop-up kitchen's editable OpenTable campaign tag
 * (`bookingCampaign`, e.g. `chezpickle` for `&ot_campaign=chezpickle`) from
 * its slug when blank, and put any series that is already on the website
 * in step (leaving unpublished drafts unpublished).
 *
 * Uses setEventBookingCampaign so legacy series with incomplete schedules
 * (for example repeating series with no First night yet) still backfill cleanly.
 * Leaves deals (promotions), deleted series, and any series that already
 * has a campaign tag alone. Safe to run again; --dry-run changes nothing.
 */
import { listEvents, setEventBookingCampaign } from "../ops/site/src/events/server/event-store.js";
import { normalizeBookingCampaign } from "../shared/booking-campaign.js";
import { eventInStepWithWebsite, opsDataForMigration, putEventOnWebsiteNow } from "../scripts/lib/ops-migration.mjs";

export const app = "ops";
export const phase = "post";
export const about = "Events: backfill OpenTable campaign tag from series slug for events and pop-ups";

const title = (event) => `"${event.name}" (event ${event.id})`;
const onWebsite = (event) =>
  event.publish?.preview !== "unpublished" || event.publish?.live !== "unpublished";

export async function up({ env, d1, processEnv, log, dryRun = false }) {
  const data = await opsDataForMigration({ env, d1, dryRun, log, processEnv });
  const events = await listEvents(data.env, { withDeleted: true });
  const results = {};

  for (const event of events) {
    const key = event.slug || String(event.id);
    if (event.deletedAt) {
      log(`left alone: ${title(event)} is deleted in ops`);
      results[key] = { status: "deleted", published: false };
      continue;
    }
    if (event.category === "promotion") {
      log(`left alone: ${title(event)} is a deal`);
      results[key] = { status: "promotion", published: false };
      continue;
    }
    const published = onWebsite(event);
    const current = normalizeBookingCampaign(event.bookingCampaign);
    if (current) {
      if (!published || eventInStepWithWebsite(event)) {
        log(
          `Nothing to do: ${title(event)} already has campaign "${current}"${
            published ? " and the website is in step." : " (not on the website yet)."
          }`,
        );
        results[key] = { status: "there", campaign: current, published: false };
        continue;
      }
      if (dryRun) {
        log(`would put ${title(event)} on the website with campaign "${current}"`);
        results[key] = { status: "there", campaign: current, published: false };
        continue;
      }
      const live = await putEventOnWebsiteNow(data.env, event.id);
      log(`${title(live)} is on the website: /whats-on/${live.slug} (campaign "${current}")`);
      results[key] = { status: "there", campaign: current, published: true };
      continue;
    }

    const campaign = normalizeBookingCampaign(event.slug);
    if (!campaign) {
      log(`left alone: ${title(event)} has no letters or numbers in its slug`);
      results[key] = { status: "skipped", published: false };
      continue;
    }
    if (dryRun) {
      log(
        `would set campaign of ${title(event)} to "${campaign}"${
          published ? " and put it on the website" : " (not on the website yet)"
        }`,
      );
      results[key] = { status: "updated", campaign, published: false };
      continue;
    }
    const updated = await setEventBookingCampaign(data.env, event.id, campaign);
    log(`set campaign of ${title(updated)} to "${campaign}"`);
    if (!published) {
      results[key] = { status: "updated", campaign, published: false };
      continue;
    }
    const live = await putEventOnWebsiteNow(data.env, updated.id);
    log(`${title(live)} is on the website: /whats-on/${live.slug}`);
    results[key] = { status: "updated", campaign, published: true };
  }

  return results;
}
