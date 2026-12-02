/**
 * Tidy the card lines (`shortDescription`) for the pop-up kitchens and
 * Cocktail Hour: replace the typoed raw date lists ("aRoman pinsa on 3, 9,
 * 10…", "aBurgers on 4, 5, 8…") and truncated "20% OFF ALL COCKTAIL" with
 * short, readable copy that pairs cleanly with day cards and deals.
 *
 * Goes through the editor's own save (event-store.js updateEvent) and puts
 * each changed series on the website (ops-migration.mjs putEventOnWebsiteNow).
 * Leaves any series alone if the owner has written a different line since.
 * Safe to run again; --dry-run (with --only) changes nothing anywhere.
 */
import { listEvents, updateEvent } from "../ops/site/src/events/server/event-store.js";
import { eventInStepWithWebsite, opsDataForMigration, putEventOnWebsiteNow } from "../scripts/lib/ops-migration.mjs";

export const app = "ops";
export const phase = "post";
export const about = "Events: replace numbered date lists and truncated copy on pop-up and Cocktail Hour card lines";

export const CARD_LINES = [
  {
    slug: "pinsa-a-roma",
    shortDescription: "Light, crisp Roman pinsa, fries, dips and tiramisù, made by a crew from Salento.",
    shouldReplace: (current) => !current || /^aRoman pinsa\b/i.test(current) || /\bon\s+\d+(?:\s*,\s*\d+)+/.test(current),
  },
  {
    slug: "chez-pickle",
    shortDescription: "Proper, generous smashed burgers and fries to go with a drink by the canal.",
    shouldReplace: (current) => !current || /^aBurgers\b/i.test(current) || /\bon\s+\d+(?:\s*,\s*\d+)+/.test(current),
  },
  {
    slug: "from-wednesday-to-saturday-is-the-cocktail-hour",
    shortDescription: "Every cocktail on the menu: spritzes, classics and house specials.",
    shouldReplace: (current) => !current || /^20%\s*OFF\s+ALL\s+COCKTAIL$/i.test(current),
  },
];

const title = (event) => `"${event.name}" (event ${event.id})`;

function findBySlug(events, slug) {
  return events.find((event) => event.slug === slug) || events.find((event) => (event.formerSlugs || []).includes(slug)) || null;
}

export async function up({ env, d1, processEnv, log, dryRun = false }) {
  const data = await opsDataForMigration({ env, d1, dryRun, log, processEnv });
  const events = await listEvents(data.env, { withDeleted: true });
  const results = {};

  for (const target of CARD_LINES) {
    const found = findBySlug(events, target.slug);
    if (!found) {
      log(`left alone: no event at /whats-on/${target.slug}`);
      results[target.slug] = { status: "missing", published: false };
      continue;
    }
    if (found.deletedAt) {
      log(`left alone: ${title(found)} is deleted in ops; nothing was changed`);
      results[target.slug] = { status: "deleted", published: false };
      continue;
    }
    const current = String(found.shortDescription || "").trim();
    if (current === target.shortDescription) {
      if (eventInStepWithWebsite(found)) {
        log(`Nothing to do: ${title(found)} already has its card line and the website is in step.`);
        results[target.slug] = { status: "there", published: false };
        continue;
      }
      if (dryRun) {
        log(`would put ${title(found)} on the website with its card line`);
        results[target.slug] = { status: "there", published: false };
        continue;
      }
      const live = await putEventOnWebsiteNow(data.env, found.id);
      log(`${title(live)} is on the website: /whats-on/${live.slug}`);
      results[target.slug] = { status: "there", published: true };
      continue;
    }
    if (!target.shouldReplace(current)) {
      log(`left alone: ${title(found)} has a card line of its own (${JSON.stringify(current)}); it was not replaced`);
      results[target.slug] = { status: "owner's", published: false };
      continue;
    }
    if (dryRun) {
      log(`would update card line of ${title(found)} to ${JSON.stringify(target.shortDescription)} and put it on the website`);
      results[target.slug] = { status: "updated", published: false };
      continue;
    }
    const updated = await updateEvent(data.env, found.id, { shortDescription: target.shortDescription });
    log(`updated card line of ${title(updated)}`);
    const live = await putEventOnWebsiteNow(data.env, updated.id);
    log(`${title(live)} is on the website: /whats-on/${live.slug}`);
    results[target.slug] = { status: "updated", published: true };
  }

  return results;
}
