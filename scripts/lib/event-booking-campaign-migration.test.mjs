/**
 * migrations/2026-12-03-event-booking-campaign.mjs, run against a D1 with
 * the real schema and faked Sanity/Calendar/Drive: dry run, backfilling legacy
 * blank rows + publishing to Sanity, skipping deals/deleted, keeping custom
 * campaign tags untouched, and idempotency on rerun.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, vi } from "vitest";
import { d1EventRepository } from "../../ops/site/src/events/server/adapters/d1-events.js";
import { d1MenuRepository } from "../../ops/site/src/menu/server/adapters/d1-menu.js";
import { d1VenueRepository } from "../../ops/site/src/venue/server/adapters/d1-venue.js";
import { createEvent, getEvent, setEventDeletedAt, updateEvent } from "../../ops/site/src/events/server/event-store.js";
import { runWebsiteJob } from "../../ops/site/src/events/server/website-jobs.js";
import { createFakeWorld } from "../../ops/site/src/testing/fake-world.js";
import { createTestD1 } from "../../shared/testing/d1-sqlite.js";
import * as campaignMigration from "../../migrations/2026-12-03-event-booking-campaign.mjs";

const TODAY = "2026-12-03";

describe("2026-12-03-event-booking-campaign", () => {
  let world;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T12:00:00Z`) });
    world = await createFakeWorld();
    world.install();
  });
  afterEach(() => {
    world.restore();
    vi.useRealTimers();
  });

  const opsEnv = (db) => ({
    ...world.env,
    eventRepository: d1EventRepository(db),
    menuRepository: d1MenuRepository(db),
    venueRepository: d1VenueRepository(db),
  });

  async function untilReady(env, id) {
    for (let step = 0; step < 60; step += 1) {
      const result = await runWebsiteJob(env, { eventId: id });
      assert.equal(result.failed || "", "", `website job failed: ${result.failed}`);
      if (result.done) return;
    }
    throw new Error("the website job never finished");
  }

  async function seedLegacySeries(db, { name, category, bookingCampaign = null }) {
    const env = opsEnv(db);
    const created = await createEvent(env, {
      name,
      category,
      description: `${name} at Gwenda.`,
      startsOn: TODAY,
      endsOn: "2026-12-30",
      repeatUnit: "week",
      repeatEvery: 1,
      weekdays: ["thu"],
    });
    // Simulate pre-migration DB rows that have NULL/custom booking_campaign before the column existed.
    await db
      .prepare("UPDATE events SET booking_campaign = ? WHERE id = ?")
      .bind(bookingCampaign, Number(created.id))
      .run();
    await untilReady(env, created.id);
    return getEvent(env, created.id);
  }

  async function seedAll(db) {
    const chez = await seedLegacySeries(db, { name: "Chez Pickle", category: "popup" });
    const jazz = await seedLegacySeries(db, { name: "Jazz Night", category: "event" });
    const custom = await seedLegacySeries(db, {
      name: "Pinsa A Roma",
      category: "popup",
      bookingCampaign: "custompinsa",
    });
    const draft = await seedLegacySeries(db, { name: "Gwenda Selects", category: "event" });
    // Simulate a legacy repeating draft with no First night (`starts_on = NULL`) and never published.
    await db
      .prepare("UPDATE events SET starts_on = NULL, booking_campaign = NULL WHERE id = ?")
      .bind(Number(draft.id))
      .run();
    await db.prepare("DELETE FROM event_dates WHERE event_id = ?").bind(Number(draft.id)).run();
    const deal = await seedLegacySeries(db, { name: "Cocktail Hour", category: "promotion" });
    const trashed = await seedLegacySeries(db, { name: "Old Night", category: "event" });
    await setEventDeletedAt(opsEnv(db), trashed.id, TODAY);
    return { chez, jazz, custom, draft, deal, trashed };
  }

  async function run(db, { dryRun = false } = {}) {
    const lines = [];
    const result = await campaignMigration.up({
      env: "dev",
      d1: () => db,
      processEnv: world.env,
      dryRun,
      log: (line) => lines.push(line),
    });
    return { result, text: lines.join("\n") };
  }

  const publishedSeries = (slug) => world.sanity.view("published").find((doc) => doc._id === `series-${slug}`);
  const stored = async (db) => JSON.stringify(await d1EventRepository(db).exportAll());

  it("a dry run changes nothing, and says what it would do", async () => {
    const db = createTestD1("ops");
    await seedAll(db);
    const before = await stored(db);

    const { result, text } = await run(db, { dryRun: true });
    assert.deepEqual(result, {
      "chez-pickle": { status: "updated", campaign: "chezpickle", published: false },
      "jazz-night": { status: "updated", campaign: "jazznight", published: false },
      "pinsa-a-roma": { status: "there", campaign: "custompinsa", published: false },
      "gwenda-selects": { status: "updated", campaign: "gwendaselects", published: false },
      "cocktail-hour": { status: "promotion", published: false },
      "old-night": { status: "deleted", published: false },
    });
    assert.equal(await stored(db), before);
    assert.match(text, /would set campaign of "Chez Pickle" \(event \d+\) to "chezpickle"/);
  });

  it("backfills empty campaigns in ops and Sanity, keeps custom ones, and is idempotent", async () => {
    const db = createTestD1("ops");
    const { chez, jazz, custom, draft, deal } = await seedAll(db);
    // Bring custom series snapshots clean via normal save so we check custom isn't overwritten.
    await updateEvent(opsEnv(db), custom.id, { bookingCampaign: "custompinsa" });
    await untilReady(opsEnv(db), custom.id);

    const { result } = await run(db);
    assert.deepEqual(result, {
      "chez-pickle": { status: "updated", campaign: "chezpickle", published: true },
      "jazz-night": { status: "updated", campaign: "jazznight", published: true },
      "pinsa-a-roma": { status: "there", campaign: "custompinsa", published: false },
      "gwenda-selects": { status: "updated", campaign: "gwendaselects", published: false },
      "cocktail-hour": { status: "promotion", published: false },
      "old-night": { status: "deleted", published: false },
    });

    const env = opsEnv(db);
    assert.equal((await getEvent(env, chez.id)).bookingCampaign, "chezpickle");
    assert.equal(publishedSeries("chez-pickle").bookingCampaign, "chezpickle");
    assert.equal((await getEvent(env, jazz.id)).bookingCampaign, "jazznight");
    assert.equal(publishedSeries("jazz-night").bookingCampaign, "jazznight");
    assert.equal((await getEvent(env, custom.id)).bookingCampaign, "custompinsa");
    assert.equal(publishedSeries("pinsa-a-roma").bookingCampaign, "custompinsa");
    assert.equal((await getEvent(env, draft.id)).bookingCampaign, "gwendaselects");
    assert.equal((await getEvent(env, deal.id)).bookingCampaign, "");
    assert.equal("bookingCampaign" in publishedSeries("cocktail-hour"), false);

    const before = await stored(db);
    const again = await run(db);
    assert.deepEqual(again.result, {
      "chez-pickle": { status: "there", campaign: "chezpickle", published: false },
      "jazz-night": { status: "there", campaign: "jazznight", published: false },
      "pinsa-a-roma": { status: "there", campaign: "custompinsa", published: false },
      "gwenda-selects": { status: "there", campaign: "gwendaselects", published: false },
      "cocktail-hour": { status: "promotion", published: false },
      "old-night": { status: "deleted", published: false },
    });
    assert.equal(await stored(db), before);
    assert.match(again.text, /Nothing to do/);
  });
});
