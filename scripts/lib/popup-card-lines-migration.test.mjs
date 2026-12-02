/**
 * migrations/2026-12-02-popup-card-lines.mjs, run against a D1 with the real
 * schema and faked Sanity/Calendar/Drive: dry run, replacing empty/typoed card
 * lines, idempotency on rerun, and leaving custom owner-written lines alone.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, vi } from "vitest";
import { d1EventRepository } from "../../ops/site/src/events/server/adapters/d1-events.js";
import { d1MenuRepository } from "../../ops/site/src/menu/server/adapters/d1-menu.js";
import { d1VenueRepository } from "../../ops/site/src/venue/server/adapters/d1-venue.js";
import { createEvent, getEvent, updateEvent } from "../../ops/site/src/events/server/event-store.js";
import { runWebsiteJob } from "../../ops/site/src/events/server/website-jobs.js";
import { createFakeWorld } from "../../ops/site/src/testing/fake-world.js";
import { createTestD1 } from "../../shared/testing/d1-sqlite.js";
import * as popupCardLines from "../../migrations/2026-12-02-popup-card-lines.mjs";

const TODAY = "2026-12-02";

describe("2026-12-02-popup-card-lines", () => {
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

  async function seedSeries(db, { name, category, shortDescription, weekdays = ["wed", "thu"] }) {
    const env = opsEnv(db);
    const event = await createEvent(env, {
      name,
      category,
      shortDescription,
      description: `${name} at Gwenda.`,
      startsOn: TODAY,
      endsOn: "2026-12-30",
      repeatUnit: "week",
      repeatEvery: 1,
      weekdays,
    });
    await untilReady(env, event.id);
    return getEvent(env, event.id);
  }

  async function seedAll(db) {
    const pinsa = await seedSeries(db, {
      name: "Pinsa A Roma",
      category: "popup",
      shortDescription: "aRoman pinsa on 3, 9, 10, 11, 15, 16, 22, 23, 29 & 30 Dec.",
    });
    const chez = await seedSeries(db, {
      name: "Chez Pickle",
      category: "popup",
      shortDescription: "aBurgers on 4, 5, 8, 12 Dec + Christmas pop-up 17–19 Dec, 5–10pm.",
    });
    const cocktail = await seedSeries(db, {
      name: "Cocktail Hour",
      category: "promotion",
      shortDescription: "20% OFF ALL COCKTAIL",
    });
    // Match the production slug used by Cocktail Hour.
    await updateEvent(opsEnv(db), cocktail.id, { slug: "from-wednesday-to-saturday-is-the-cocktail-hour" });
    await untilReady(opsEnv(db), cocktail.id);
    return { pinsa, chez, cocktail };
  }

  async function run(db, { dryRun = false } = {}) {
    const lines = [];
    const result = await popupCardLines.up({
      env: "dev",
      d1: () => db,
      processEnv: world.env,
      dryRun,
      log: (line) => lines.push(line),
    });
    return { result, text: lines.join("\n") };
  }

  const publishedSeries = (id) => world.sanity.view("published").find((doc) => doc._id === `series-${id}`);
  const stored = async (db) => JSON.stringify(await d1EventRepository(db).exportAll());

  it("a dry run changes nothing, and says what it would do", async () => {
    const db = createTestD1("ops");
    await seedAll(db);
    const before = await stored(db);
    const { result, text } = await run(db, { dryRun: true });
    assert.deepEqual(result, {
      "pinsa-a-roma": { status: "updated", published: false },
      "chez-pickle": { status: "updated", published: false },
      "from-wednesday-to-saturday-is-the-cocktail-hour": { status: "updated", published: false },
    });
    assert.equal(await stored(db), before);
    assert.match(text, /would update card line of "Pinsa A Roma"/);
  });

  it("replaces old card lines in ops and on the website; again, nothing to do", async () => {
    const db = createTestD1("ops");
    const { pinsa, chez, cocktail } = await seedAll(db);

    const { result } = await run(db);
    assert.deepEqual(result, {
      "pinsa-a-roma": { status: "updated", published: true },
      "chez-pickle": { status: "updated", published: true },
      "from-wednesday-to-saturday-is-the-cocktail-hour": { status: "updated", published: true },
    });

    const env = opsEnv(db);
    for (const [record, slug] of [
      [pinsa, "pinsa-a-roma"],
      [chez, "chez-pickle"],
      [cocktail, "from-wednesday-to-saturday-is-the-cocktail-hour"],
    ]) {
      const target = popupCardLines.CARD_LINES.find((row) => row.slug === slug);
      assert.equal((await getEvent(env, record.id)).shortDescription, target.shortDescription);
      assert.equal(publishedSeries(slug).shortDescription, target.shortDescription);
    }

    const before = await stored(db);
    const again = await run(db);
    assert.deepEqual(again.result, {
      "pinsa-a-roma": { status: "there", published: false },
      "chez-pickle": { status: "there", published: false },
      "from-wednesday-to-saturday-is-the-cocktail-hour": { status: "there", published: false },
    });
    assert.equal(await stored(db), before);
    assert.match(again.text, /Nothing to do/);
  });

  it("never overwrites a custom card line written by the owner", async () => {
    const db = createTestD1("ops");
    const { pinsa } = await seedAll(db);
    await updateEvent(opsEnv(db), pinsa.id, { shortDescription: "Fresh pinsa straight from the oven." });
    await untilReady(opsEnv(db), pinsa.id);

    const { result, text } = await run(db);
    assert.deepEqual(result["pinsa-a-roma"], { status: "owner's", published: false });
    assert.equal((await getEvent(opsEnv(db), pinsa.id)).shortDescription, "Fresh pinsa straight from the oven.");
    assert.match(text, /has a card line of its own/);
  });
});
