/**
 * migrations/2026-12-03-chez-pickle-christmas-menu.mjs against D1 with the real schema:
 * dry-run leaves the database untouched, preload creates Christmas Menu in Draft with
 * all Burgers, Fries, Dips, and Cake items without clashing with existing Chez Pickle
 * sections/items, and rerunning is a no-op.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, vi } from "vitest";
import { createEvent } from "../../ops/site/src/events/server/event-store.js";
import { d1EventRepository } from "../../ops/site/src/events/server/adapters/d1-events.js";
import { d1MenuRepository } from "../../ops/site/src/menu/server/adapters/d1-menu.js";
import { createMenuItem, createMenuSection } from "../../ops/site/src/menu/server/menu-store.js";
import { createMenu, getMenu, listMenus } from "../../ops/site/src/menu/server/menus.js";
import { d1VenueRepository } from "../../ops/site/src/venue/server/adapters/d1-venue.js";
import { createFakeWorld } from "../../ops/site/src/testing/fake-world.js";
import { createTestD1 } from "../../shared/testing/d1-sqlite.js";
import * as xmasMigration from "../../migrations/2026-12-03-chez-pickle-christmas-menu.mjs";

const TODAY = "2026-12-03";

describe("2026-12-03-chez-pickle-christmas-menu", () => {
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

  async function seedChezPickle(db) {
    const env = opsEnv(db);
    const event = await createEvent(env, {
      name: "Chez Pickle",
      category: "popup",
      description: "Smashed burgers.",
      startsOn: "2026-11-12",
      repeatUnit: "week",
      repeatEvery: 1,
      weekdays: ["wed", "thu", "fri", "sat", "sun"],
    });
    const base = await createMenu(env, {
      name: "Chez Pickle",
      kind: "kitchen",
      startsOn: "2026-11-12",
      days: ["wed", "thu", "fri", "sat", "sun"],
      popupSeriesId: event.id,
    });
    const chapter = await createMenuSection(env, {
      title: "Chez Pickle",
      slug: "chez-pickle",
      menuId: base.id,
    });
    const burgers = await createMenuSection(env, {
      title: "Burgers",
      slug: "burgers",
      parentId: chapter._id,
    });
    await createMenuItem(env, {
      name: "OG Burger",
      price: "14",
      sectionId: burgers._id,
      placements: [{ channel: "digital", sectionId: burgers._id }],
    });
    return { env, event, base };
  }

  it("dry-run makes no writes, real run preloads Christmas Menu as Draft, and rerun is a no-op", async () => {
    const db = createTestD1("ops");
    await seedChezPickle(db);
    const env = opsEnv(db);
    const logs = [];
    const log = (line) => logs.push(line);

    const dry = await xmasMigration.up({ env, d1: () => db, log, dryRun: true });
    assert.equal(dry.status, "created");
    assert.equal(dry.itemCount, 12);
    assert.equal((await listMenus(env)).menus.length, 1);

    const ran = await xmasMigration.up({ env, d1: () => db, log });
    assert.equal(ran.status, "created");
    assert.equal(ran.itemCount, 12);

    const { menus } = await listMenus(env);
    const xmas = menus.find((m) => m.name === "Christmas Menu");
    assert.ok(xmas);
    assert.equal(xmas.enabled, false);
    assert.equal(xmas.status, "draft");
    assert.equal(xmas.statusLabel, "Draft");
    assert.equal(xmas.startsOn, "2026-12-17");
    assert.equal(xmas.endsOn, "2026-12-19");
    assert.deepEqual(xmas.days, ["thu", "fri", "sat"]);
    assert.equal(xmas.itemCount, 12);

    const page = await getMenu(env, xmas.id);
    assert.deepEqual(
      page.items[0].groups.map((g) => [g.title, g.items.length]),
      [
        ["Burgers", 3],
        ["Fries", 3],
        ["Dips", 5],
        ["Cake", 1],
      ],
    );

    const rerun = await xmasMigration.up({ env, d1: () => db, log });
    assert.equal(rerun.status, "there");
    assert.equal((await listMenus(env)).menus.length, 2);
  });

  it("skips cleanly when Chez Pickle is not in ops", async () => {
    const db = createTestD1("ops");
    const env = opsEnv(db);
    const logs = [];
    const res = await xmasMigration.up({ env, d1: () => db, log: (l) => logs.push(l) });
    assert.equal(res.status, "missing");
  });
});
