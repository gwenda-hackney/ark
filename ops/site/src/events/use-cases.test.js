/**
 * Use cases: what an editor does with events in ops, end to end through the
 * real API handlers, with D1 (SQLite), Sanity and Google faked (testing/fake-world.js).
 * Each test checks what the editor sees (the event's status line) as well as
 * what reached the calendar and the website.
 *
 * A saved event goes on the website by itself ("events: the website follows
 * a save", last in this file). The blocks before it turn that off
 * (waitForUpdateWebsite: the setting website.auto_update = off), so each can
 * look at the preview before the website changes, and Update website, which
 * stays as the way to do it by hand, is covered throughout.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, vi } from "vitest";
import { eventHeaderFlag } from "./event-header-status.ts";
import { callApi, createFakeWorld } from "../testing/fake-world.js";
import {
  onRequestPut as addNight,
  onRequestDelete as deleteNight,
  onRequestPatch as editNight,
} from "../../functions/api/events/[id]/dates/[date].js";
import { onRequestPost as publishEvent } from "../../functions/api/events/[id]/publish.js";
import {
  onRequestDelete as deleteEvent,
  onRequestGet as getEvent,
  onRequestPatch as editEvent,
} from "../../functions/api/events/[id].js";
import { onRequestGet as listEvents, onRequestPost as createEvent } from "../../functions/api/events/index.js";
import { onRequestPost as restoreEvent } from "../../functions/api/events/[id]/restore.js";
import { onRequestPost as syncCalendar } from "../../functions/api/events/[id]/calendar-sync.js";
import { onRequestDelete as removeImage, onRequestPost as uploadImage } from "../../functions/api/events/[id]/image.js";
import { onRequestDelete as removeLogo, onRequestPost as uploadLogo } from "../../functions/api/events/[id]/logo.js";
import { onRequestPost as uploadNightImage } from "../../functions/api/events/[id]/dates/[date]/image.js";
import { onRequestPost as runWebsiteJob } from "../../functions/api/web/jobs.js";
import { onRequestPost as uploadGalleryPhoto } from "../../functions/api/events/[id]/gallery.js";
import { onRequestPost as tick } from "../../functions/api/web/tick.js";
import { onRequestDelete as removeGalleryPhoto } from "../../functions/api/events/[id]/gallery/[key].js";
import { onRequestPost as release } from "../../functions/api/web/release.js";
import { resetConfigCacheForTests } from "../../../../shared/config.js";
import { eventPath, sectionEvents } from "./event-lists.ts";
import { filterByCategory } from "./event-category.ts";
import { groupEventSchedule } from "./event-schedule.ts";

/** ISO date `days` from today. */
function daysFromNow(days) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The first date after today on `weekday` (0 = Sunday). */
function nextWeekday(weekday) {
  for (let days = 1; days <= 7; days += 1) {
    const iso = daysFromNow(days);
    if (new Date(`${iso}T12:00:00Z`).getUTCDay() === weekday) return iso;
  }
  throw new Error("unreachable");
}

function addDays(iso, days) {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Turn off "saved events go on the website by themselves": they wait for Update website. */
function waitForUpdateWebsite(world) {
  world.setConfig("website.auto_update", "off");
}

const WEDNESDAY = 3;
const SATURDAY = 6;

function weeklySeries(overrides = {}) {
  return {
    name: "Negroni Chess Society",
    shortDescription: "Chess by the canal.",
    description: "Boards out, negronis poured.",
    startTime: "19:00",
    endTime: "23:00",
    startsOn: nextWeekday(WEDNESDAY),
    endsOn: daysFromNow(60),
    repeatUnit: "week",
    repeatEvery: 1,
    weekdays: ["wed"],
    ...overrides,
  };
}

/** Everything an editor does, as API calls against one fake world. */
function editor(world) {
  const id = (event) => String(event.id ?? event);
  return {
    async create(body) {
      const res = await callApi(world, createEvent, { method: "POST", path: "/api/events", body });
      assert.equal(res.status, 201, JSON.stringify(res.data));
      return res.data.event;
    },
    async tryCreate(body) {
      return callApi(world, createEvent, { method: "POST", path: "/api/events", body });
    },
    async edit(event, body) {
      const res = await callApi(world, editEvent, {
        method: "PATCH",
        path: `/api/events/${id(event)}`,
        params: { id: id(event) },
        body,
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data.event;
    },
    async addNight(event, date, body = {}) {
      const res = await callApi(world, addNight, {
        method: "PUT",
        path: `/api/events/${id(event)}/dates/${date}`,
        params: { id: id(event), date },
        body,
      });
      assert.ok([200, 201].includes(res.status), JSON.stringify(res.data));
      return res.data;
    },
    async editNight(event, date, body) {
      const res = await callApi(world, editNight, {
        method: "PATCH",
        path: `/api/events/${id(event)}/dates/${date}`,
        params: { id: id(event), date },
        body,
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data;
    },
    /** One step of the background job, as the open app runs them. */
    async jobStep(event) {
      const res = await callApi(world, runWebsiteJob, {
        method: "POST",
        path: "/api/web/jobs",
        body: { eventId: id(event) },
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data;
    },
    /** "Try again" on an event the job gave up on. */
    async retryJob(event) {
      const res = await callApi(world, runWebsiteJob, {
        method: "POST",
        path: "/api/web/jobs",
        body: { eventId: id(event), retry: true },
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data;
    },
    /** The cron's pass when nobody has ops open: one step for whichever event is waiting. */
    async cronStep() {
      const res = await callApi(world, runWebsiteJob, { method: "POST", path: "/api/web/jobs", body: {} });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data;
    },
    /** Let the background job finish (calendar, preview copy and, unless turned off, the website). */
    async waitUntilReady(event) {
      for (let step = 0; step < 40; step += 1) {
        const res = await callApi(world, runWebsiteJob, {
          method: "POST",
          path: "/api/web/jobs",
          body: { eventId: id(event) },
        });
        assert.equal(res.status, 200, JSON.stringify(res.data));
        assert.equal(res.data.failed || "", "", `website job failed: ${res.data.failed}`);
        if (res.data.done) return;
      }
      throw new Error("the website job never finished");
    },
    async updateWebsite(event) {
      const res = await callApi(world, publishEvent, {
        method: "POST",
        path: `/api/events/${id(event)}/publish`,
        params: { id: id(event) },
        body: { target: "production", confirm: "production" },
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data;
    },
    /** Delete one night (`scope`: this, following, all), as the night's Delete button does. */
    async deleteNight(event, date, scope = "this") {
      const res = await callApi(world, deleteNight, {
        method: "DELETE",
        path: `/api/events/${id(event)}/dates/${date}`,
        params: { id: id(event), date },
        body: { scope },
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data;
    },
    async deleteEvent(event) {
      const res = await callApi(world, deleteEvent, {
        method: "DELETE",
        path: `/api/events/${id(event)}`,
        params: { id: id(event) },
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data;
    },
    /** Restore on the Website page: undo a delete that hasn't reached the website. */
    async restore(event) {
      const res = await callApi(world, restoreEvent, {
        method: "POST",
        path: `/api/events/${id(event)}/restore`,
        params: { id: id(event) },
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data;
    },
    /** Website page → Update website: publish everything waiting. */
    async publishAll() {
      const res = await callApi(world, release, {
        method: "POST",
        path: "/api/web/release",
        body: { confirm: "production" },
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data;
    },
    /** The events list. */
    async list() {
      const res = await callApi(world, listEvents, { path: "/api/events" });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data.events;
    },
    /** Website → Dev tools → Discard (admin; everyone is an admin on dev). */
    async discardPreview(ids) {
      const res = await callApi(world, release, {
        method: "POST",
        path: "/api/web/release",
        body: { confirm: "preview", direction: "discard", ...(ids ? { ids } : {}) },
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data;
    },
    /** Upload a photo: the series' main image, or with `date` one night's own. */
    async uploadImage(event, { name = "flyer.jpg", type = "image/jpeg", bytes = 2048, date } = {}) {
      const form = new FormData();
      form.set("file", new File([new Uint8Array(bytes).fill(7)], name, { type }));
      const path = date ? `/api/events/${id(event)}/dates/${date}/image` : `/api/events/${id(event)}/image`;
      return callApi(world, date ? uploadNightImage : uploadImage, {
        method: "POST",
        path,
        params: date ? { id: id(event), date } : { id: id(event) },
        body: form,
      });
    },
    async removeImage(event) {
      const res = await callApi(world, removeImage, {
        method: "DELETE",
        path: `/api/events/${id(event)}/image`,
        params: { id: id(event) },
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data.event;
    },
    /** Images tab: a pop-up kitchen's logo, added or replaced. */
    async uploadLogo(event, { name = "logo.png", type = "image/png", bytes = 1024, fill = 9 } = {}) {
      const form = new FormData();
      form.set("file", new File([new Uint8Array(bytes).fill(fill)], name, { type }));
      return callApi(world, uploadLogo, {
        method: "POST",
        path: `/api/events/${id(event)}/logo`,
        params: { id: id(event) },
        body: form,
      });
    },
    async removeLogo(event) {
      const res = await callApi(world, removeLogo, {
        method: "DELETE",
        path: `/api/events/${id(event)}/logo`,
        params: { id: id(event) },
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data.event;
    },
    /** Images tab: add a gallery photo, to the series or (`date`) one night. Returns the photo, newest first. */
    async addGalleryPhoto(event, { date = "", name = "crowd.jpg", fill = 3, status = 200 } = {}) {
      const form = new FormData();
      form.set("file", new File([new TextEncoder().encode(name), new Uint8Array(4096).fill(fill)], name, { type: "image/jpeg" }));
      const res = await callApi(world, uploadGalleryPhoto, {
        method: "POST",
        path: `/api/events/${id(event)}/gallery${date ? `?date=${date}` : ""}`,
        params: { id: id(event) },
        body: form,
      });
      assert.equal(res.status, status, JSON.stringify(res.data));
      return res.data.event?.gallery?.[0];
    },
    async removeGalleryPhoto(event, photo) {
      const res = await callApi(world, removeGalleryPhoto, {
        method: "DELETE",
        path: `/api/events/${id(event)}/gallery/${photo.key}`,
        params: { id: id(event), key: photo.key },
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data.event;
    },
    /** One scheduler run of the Drive copy. */
    async copyToDrive() {
      const res = await callApi(world, tick, {
        method: "POST",
        path: "/api/web/tick?step=drive",
        headers: { Authorization: `Bearer ${world.env.DEPLOY_WEBHOOK_SECRET}` },
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data.drive;
    },
    /** The event's "Sync calendar" button. */
    async syncCalendar(event) {
      const res = await callApi(world, syncCalendar, {
        method: "POST",
        path: `/api/events/${id(event)}/calendar-sync`,
        params: { id: id(event) },
      });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data;
    },
    async open(event) {
      const res = await callApi(world, getEvent, { path: `/api/events/${id(event)}`, params: { id: id(event) } });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data.event;
    },
    /** The status line the editor sees on the event. */
    async sees(event) {
      return eventHeaderFlag((await this.open(event)).publish, false).label;
    },
  };
}

/** Until `stop()`: Sanity refuses anything written to the website itself; drafts still save. */
function refusePublishing(message) {
  const faked = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    const live =
      url.includes("/data/mutate/") &&
      JSON.parse(String(init.body || "{}")).mutations?.some(
        (mutation) => mutation.createOrReplace && !String(mutation.createOrReplace._id).startsWith("drafts."),
      );
    return live ? new Response(JSON.stringify({ message }), { status: 500 }) : faked(input, init);
  };
  return { stop: () => (globalThis.fetch = faked) };
}

/**
 * Until `stop()`: the settings can't be read (the config database turns
 * reads away, as when it is overloaded). Nothing a request read earlier is kept.
 */
function settingsUnreadable(world) {
  const db = world.env.CONFIG_DB;
  resetConfigCacheForTests();
  world.env.CONFIG_DB = {
    prepare() {
      throw new Error("D1_ERROR: too many requests");
    },
    batch: async () => {
      throw new Error("D1_ERROR: too many requests");
    },
  };
  return {
    stop() {
      world.env.CONFIG_DB = db;
      resetConfigCacheForTests();
    },
  };
}

/** Night documents on the live site, by date. */
function liveNights(world) {
  return world.sanity
    .published("event")
    .map((doc) => doc.date)
    .sort();
}

/** Night documents the preview shows (drafts over live, minus nights marked removed). */
function previewNights(world) {
  return world.sanity
    .view("previewDrafts")
    .filter((doc) => doc._type === "event" && !doc.removed)
    .map((doc) => doc.date)
    .sort();
}

/** Dates with a Google Calendar entry. */
function calendarDates(world) {
  return world.google
    .calendar()
    .map((entry) => (entry.start?.dateTime || entry.start?.date || "").slice(0, 10))
    .sort();
}

describe("events: creating", () => {
  let world;
  let ops;
  beforeEach(async () => {
    world = await createFakeWorld();
    waitForUpdateWebsite(world);
    world.install();
    ops = editor(world);
  });
  afterEach(() => world.restore());

  it("a weekly series: saved, got ready in the background, then live on Update website", async () => {
    const event = await ops.create(weeklySeries());

    assert.equal((await world.events().listEvents()).length, 1);
    assert.deepEqual(
      world.google.eventFolders().map((folder) => folder.name),
      ["Negroni Chess Society"],
      "a Drive folder for its photos",
    );
    assert.equal(await ops.sees(event), "Not live");

    await ops.waitUntilReady(event);
    const nights = (await world.events().exportAll()).nights.map((night) => night.date).sort();
    assert.ok(nights.length >= 8, `about nine Wednesdays in 60 days, got ${nights.length}`);
    assert.ok(nights.every((date) => new Date(`${date}T12:00:00Z`).getUTCDay() === WEDNESDAY));
    assert.equal(world.google.calendar().length, nights.length, "every night is in Google Calendar");
    assert.equal(world.sanity.published().length, 0, "nothing live before Update website");
    assert.equal(await ops.sees(event), "Not live");

    await ops.updateWebsite(event);
    const [series] = world.sanity.published("eventSeries");
    assert.equal(series.title, "Negroni Chess Society");
    assert.equal(series.schedule, "repeating");
    assert.equal(series.shortDescription, "Chess by the canal.");
    assert.deepEqual(liveNights(world), nights);
    assert.equal(world.sanity.drafts().length, 0, "no drafts left over");
    assert.equal(await ops.sees(event), "Live");
  });

  it("every other week: only alternate Wednesdays", async () => {
    const start = nextWeekday(WEDNESDAY);
    const event = await ops.create(weeklySeries({ repeatEvery: 2, startsOn: start, endsOn: addDays(start, 42) }));
    await ops.waitUntilReady(event);
    const nights = (await world.events().exportAll()).nights.map((night) => night.date).sort();
    assert.deepEqual(nights, [0, 14, 28, 42].map((days) => addDays(start, days)));
  });

  it("monthly on a date: the same day each month", async () => {
    const start = daysFromNow(10);
    const event = await ops.create(
      weeklySeries({ name: "Vinyl Swap", repeatUnit: "month", weekdays: [], startsOn: start, endsOn: daysFromNow(100) }),
    );
    await ops.waitUntilReady(event);
    const days = new Set((await world.events().exportAll()).nights.map((night) => night.date.slice(8)));
    assert.deepEqual([...days], [start.slice(8)]);
  });

  it("a special one-off event: a single night, shown as a one-off", async () => {
    const date = daysFromNow(12);
    const event = await ops.create({
      name: "Andy Caruso",
      shortDescription: "Vinyl only.",
      description: "The king of disco is back.",
      artist: "Andy Caruso",
      startTime: "20:00",
      endTime: "01:00",
      startsOn: date,
      repeatUnit: "once",
    });
    await ops.waitUntilReady(event);
    await ops.updateWebsite(event);
    const [series] = world.sanity.published("eventSeries");
    assert.equal(series.schedule, "once");
    assert.deepEqual(liveNights(world), [date]);
    assert.equal(world.google.calendar().length, 1);
    assert.equal(await ops.sees(event), "Live");
  });

  it("a promotion: marked as one in ops and on the website, and a night again when changed back", async () => {
    const night = await ops.create(weeklySeries());
    assert.equal(night.category, "event", "a night unless told otherwise");
    const refused = await ops.tryCreate(weeklySeries({ name: "Happy Hour", category: "party" }));
    assert.equal(refused.status, 400);
    assert.match(refused.data.error, /a night, a promotion or a pop-up kitchen/);

    const deal = await ops.create(weeklySeries({ name: "Happy Hour", offer: "20% off any cocktail", category: "promotion" }));
    assert.equal(deal.category, "promotion");
    assert.deepEqual(
      (await ops.list()).map((event) => [event.name, event.category]).sort(),
      [["Happy Hour", "promotion"], ["Negroni Chess Society", "event"]],
    );
    await ops.waitUntilReady(deal);
    await ops.waitUntilReady(night);
    await ops.updateWebsite(deal);
    await ops.updateWebsite(night);
    const series = (title) => world.sanity.published("eventSeries").find((doc) => doc.title === title);
    const nights = (seriesId) => world.sanity.published("event").filter((doc) => doc.seriesId === seriesId);
    assert.equal(series("Happy Hour").category, "promotion");
    assert.ok(nights("happy-hour").length > 0);
    assert.ok(nights("happy-hour").every((doc) => doc.category === "promotion"), "each of its nights says so too");
    assert.equal("category" in series("Negroni Chess Society"), false, "a night carries none");
    assert.ok(nights("negroni-chess-society").every((doc) => !("category" in doc)));
    assert.equal(await ops.sees(deal), "Live");

    // Only the category sent: the rest of the series stays, and the change waits for Update website.
    const popup = await ops.edit(deal, { category: "popup" });
    assert.equal(popup.category, "popup");
    assert.equal(popup.offer, "20% off any cocktail");
    await ops.waitUntilReady(deal);
    assert.notEqual(await ops.sees(deal), "Live", "the change is waiting");
    await ops.updateWebsite(deal);
    assert.equal(series("Happy Hour").category, "popup");

    await ops.edit(deal, { category: "event" });
    await ops.waitUntilReady(deal);
    await ops.updateWebsite(deal);
    assert.equal("category" in series("Happy Hour"), false);
    assert.ok(nights("happy-hour").every((doc) => !("category" in doc)));
  });

  it("refuses a second series with the same name", async () => {
    await ops.create(weeklySeries());
    const again = await ops.tryCreate(weeklySeries());
    assert.ok(again.status >= 400 && again.status < 500, `expected a refusal, got ${again.status}`);
    assert.equal((await world.events().listEvents()).length, 1);
  });

  it("refuses times that aren't 24-hour, and a repeating series without its first night (#245)", async () => {
    const badTime = await ops.tryCreate(weeklySeries({ startTime: "7pm" }));
    assert.equal(badTime.status, 400);
    assert.match(badTime.data.error, /24-hour/);
    // Happy Hour went live like this: every day, no start date, so no nights.
    const noStart = await ops.tryCreate(weeklySeries({ repeatUnit: "day", weekdays: [], startsOn: "", endsOn: "" }));
    assert.equal(noStart.status, 400);
    assert.match(noStart.data.error, /first night/);
    assert.equal((await world.events().listEvents()).length, 0, "nothing saved");
  });
});

// What's on's lists (#312): Events, Pop-ups and Deals each hold one kind, as
// the API lists them, and the Schedule holds every kind's nights.
describe("events: each list holds only its kind", () => {
  let world;
  let ops;
  beforeEach(async () => {
    world = await createFakeWorld();
    waitForUpdateWebsite(world);
    world.install();
    ops = editor(world);
  });
  afterEach(() => world.restore());

  async function addEverything() {
    const gig = daysFromNow(12);
    const created = [
      await ops.create(weeklySeries()),
      await ops.create({
        name: "Andy Caruso",
        description: "The king of disco is back.",
        startTime: "20:00",
        endTime: "01:00",
        startsOn: gig,
        repeatUnit: "once",
      }),
      await ops.create(
        weeklySeries({ name: "Cocktail Hour", offer: "2 for 1 cocktails", category: "promotion", weekdays: ["fri"], startsOn: nextWeekday(5) }),
      ),
      await ops.create(weeklySeries({ name: "Chez Pickle", category: "popup", weekdays: ["thu"], startsOn: nextWeekday(4) })),
      await ops.create({
        name: "Dumpling Night",
        category: "popup",
        description: "Dumplings, one night only.",
        startTime: "18:00",
        endTime: "22:00",
        startsOn: daysFromNow(20),
        repeatUnit: "once",
      }),
    ];
    for (const event of created) await ops.waitUntilReady(event);
    return { gig, events: await ops.list() };
  }

  it("Events lists the nights, Pop-ups the kitchens, Deals the deals", async () => {
    const { gig, events } = await addEverything();
    const names = (section, today = daysFromNow(0)) => sectionEvents(events, section, today).map((event) => event.name);

    assert.deepEqual(names("events"), ["Negroni Chess Society", "Andy Caruso"], "its series, then its one-offs");
    assert.deepEqual(names("popups"), ["Chez Pickle", "Dumpling Night"]);
    assert.deepEqual(names("deals"), ["Cocktail Hour"]);
    assert.deepEqual(names("events", addDays(gig, 1)), ["Negroni Chess Society"], "a one-off goes once its night has");
  });

  it("each opens at its own list's address", async () => {
    const { events } = await addEverything();
    assert.deepEqual(
      Object.fromEntries(events.map((event) => [event.name, eventPath(event).replace(/\/[^/]+$/, "")])),
      {
        "Negroni Chess Society": "/events",
        "Andy Caruso": "/events",
        "Cocktail Hour": "/deals",
        "Chez Pickle": "/popups",
        "Dumpling Night": "/popups",
      },
    );
  });

  it("the Schedule has every kind's nights, and its filter one kind's", async () => {
    const { events } = await addEverything();
    const scheduled = (kind) =>
      [...new Set(groupEventSchedule(filterByCategory(events, kind)).flatMap((week) => week.rows.map((row) => row.event.name)))].sort();
    assert.deepEqual(scheduled("all"), ["Andy Caruso", "Chez Pickle", "Cocktail Hour", "Dumpling Night", "Negroni Chess Society"]);
    assert.deepEqual(scheduled("event"), ["Andy Caruso", "Negroni Chess Society"]);
    assert.deepEqual(scheduled("popup"), ["Chez Pickle", "Dumpling Night"]);
    assert.deepEqual(scheduled("promotion"), ["Cocktail Hour"]);
  });
});

// A series with no end date keeps going (#245): 12 weeks of nights ahead, and
// as the weeks pass the new ones go on the website by themselves.
describe("events: no end date", () => {
  let world;
  let ops;
  beforeEach(async () => {
    world = await createFakeWorld();
    waitForUpdateWebsite(world);
    world.install();
    ops = editor(world);
  });
  afterEach(() => {
    vi.useRealTimers();
    world.restore();
  });

  const happyHour = () =>
    weeklySeries({ name: "Happy Hour", weekdays: ["wed", "thu", "fri", "sat"], endsOn: "" });

  it("saves with no last night and has 12 weeks of nights", async () => {
    const event = await ops.create(happyHour());
    await ops.waitUntilReady(event);
    const nights = previewNights(world);
    assert.ok(nights.length >= 44 && nights.length <= 48, `about 12 weeks of 4 nights, got ${nights.length}`);
    assert.ok(nights.at(-1) > daysFromNow(80) && nights.at(-1) <= daysFromNow(84));
  });

  it("puts the new nights on the website as the weeks pass, but not a night added by hand", async () => {
    const event = await ops.create(happyHour());
    await ops.waitUntilReady(event);
    await ops.updateWebsite(event);
    const lastBefore = liveNights(world).at(-1);

    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${daysFromNow(21)}T12:00:00Z`) });
    await ops.waitUntilReady(event);
    const live = liveNights(world);
    assert.ok(live.at(-1) > lastBefore, "new nights went live without Update website");
    assert.equal(await ops.sees(event), "Live");

    const extra = addDays(nextWeekday(1), 7); // a Monday, outside the pattern
    await ops.addNight(event, extra);
    await ops.waitUntilReady(event);
    assert.ok(!liveNights(world).includes(extra), "a night added by hand waits for Update website");
    assert.equal(await ops.sees(event), "Changed");
  });

  it("keeps an edit to a live series waiting, new nights and all", async () => {
    const event = await ops.create(happyHour());
    await ops.waitUntilReady(event);
    await ops.updateWebsite(event);
    const liveBefore = liveNights(world);

    await ops.edit(event, { description: "Two-for-one spritz." });
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${daysFromNow(21)}T12:00:00Z`) });
    await ops.waitUntilReady(event);
    assert.deepEqual(liveNights(world).filter((date) => date > liveBefore.at(-1)), [], "nothing new went live");
    assert.equal(await ops.sees(event), "Changed");
  });
});

describe("events: editing", () => {
  let world;
  let ops;
  let event;
  beforeEach(async () => {
    world = await createFakeWorld();
    waitForUpdateWebsite(world);
    world.install();
    ops = editor(world);
    event = await ops.create(weeklySeries());
    await ops.waitUntilReady(event);
    await ops.updateWebsite(event);
  });
  afterEach(() => world.restore());

  it("a change to the series waits for Update website", async () => {
    await ops.edit(event, { shortDescription: "Chess, negronis, the canal." });
    await ops.waitUntilReady(event);
    assert.equal(await ops.sees(event), "Changed");
    assert.equal(world.sanity.published("eventSeries")[0].shortDescription, "Chess by the canal.", "live copy unchanged");

    await ops.updateWebsite(event);
    assert.equal(world.sanity.published("eventSeries")[0].shortDescription, "Chess, negronis, the canal.");
    assert.equal(await ops.sees(event), "Live");
    assert.deepEqual(world.sanity.drafts().map((doc) => doc._id), [], "no drafts left behind");
  });

  it("a new web address: the old one is kept so the website can redirect it", async () => {
    const before = world.sanity.published("eventSeries")[0].slug.current;
    await ops.edit(event, { slug: "negroni-chess" });
    await ops.waitUntilReady(event);
    await ops.updateWebsite(event);
    const series = world.sanity.published("eventSeries");
    assert.equal(series.length, 1, "one series document, not two");
    assert.equal(series[0].slug.current, "negroni-chess");
    assert.deepEqual(series[0].formerSlugs, [before]);
  });

  it("slots typed on a new night are kept on that night (#151)", async () => {
    const slots = [{ label: "Open decks", startTime: "20:00", endTime: "21:00" }];
    const extra = addDays(nextWeekday(WEDNESDAY), 2); // a Friday, outside the pattern
    const inRule = addDays(nextWeekday(WEDNESDAY), 7);
    await ops.addNight(event, extra, { nightSchedule: slots });
    await ops.addNight(event, inRule, { nightSchedule: slots });
    const saved = await ops.open(event);
    for (const date of [extra, inRule]) {
      const night = saved.dates.find((row) => row.date === date);
      assert.deepEqual(night?.overrides.nightSchedule, slots, `slots on ${date}`);
      assert.equal(saved.dates.filter((row) => row.date === date).length, 1, `one row for ${date}`);
    }
  });

  it("a night added outside the pattern goes live with the series", async () => {
    const extra = addDays(nextWeekday(WEDNESDAY), 2); // a Friday
    await ops.addNight(event, extra);
    await ops.waitUntilReady(event);
    assert.equal(await ops.sees(event), "Changed");
    await ops.updateWebsite(event);
    assert.ok(liveNights(world).includes(extra));
    assert.ok(world.google.calendar().some((entry) => (entry.start?.dateTime || entry.start?.date || "").startsWith(extra)));
  });

  it("one night's own details change only that night", async () => {
    const [first, second] = liveNights(world);
    await ops.editNight(event, second, { name: "Grandmaster night", artist: "Guest: Hackney Chess Club" });
    await ops.waitUntilReady(event);
    await ops.updateWebsite(event);
    const byDate = new Map(world.sanity.published("event").map((doc) => [doc.date, doc]));
    assert.equal(byDate.get(second).title, "Grandmaster night");
    assert.notEqual(byDate.get(first).title, "Grandmaster night");
  });

  it("moving a night takes it off its old date", async () => {
    const [, second] = liveNights(world);
    const moved = addDays(second, 1);
    await ops.editNight(event, second, { date: moved });
    await ops.waitUntilReady(event);
    assert.ok(previewNights(world).includes(moved), "preview: on the new date");
    assert.ok(!previewNights(world).includes(second), "preview: off the old date");
    assert.ok(liveNights(world).includes(second), "live site unchanged until Update website");
    await ops.updateWebsite(event);
    const nights = liveNights(world);
    assert.ok(nights.includes(moved), "on the new date");
    assert.ok(!nights.includes(second), "off the old date");
  });
});

// Deleting is immediate today: the nights leave the preview, the live site and
// the calendar together. #23 makes it wait for Update website; these change then.
describe("events: deleting", () => {
  let world;
  let ops;
  let event;
  beforeEach(async () => {
    world = await createFakeWorld();
    waitForUpdateWebsite(world);
    world.install();
    ops = editor(world);
    event = await ops.create(weeklySeries());
    await ops.waitUntilReady(event);
    await ops.updateWebsite(event);
  });
  afterEach(() => world.restore());

  it("one night: off the preview and the calendar now, off the website on Update website", async () => {
    const nights = liveNights(world);
    const [first, second, third] = nights;
    await ops.deleteNight(event, second, "this");
    await ops.waitUntilReady(event);
    assert.ok(!previewNights(world).includes(second), "off the preview");
    assert.ok(!calendarDates(world).includes(second), "off the calendar");
    assert.deepEqual(liveNights(world), nights, "the website waits for Update website");
    assert.equal(await ops.sees(event), "Changed");

    await ops.updateWebsite(event);
    assert.ok(!liveNights(world).includes(second), "off the live site");
    assert.ok(liveNights(world).includes(first) && liveNights(world).includes(third));
    assert.ok(!(await ops.open(event)).dates.some((row) => row.date === second), "not in ops");
    assert.equal(await ops.sees(event), "Live");
  });

  it("this and following nights: the series ends before that night", async () => {
    const nights = liveNights(world);
    const from = nights[2];
    await ops.deleteNight(event, from, "following");
    await ops.waitUntilReady(event);
    assert.deepEqual(previewNights(world), nights.slice(0, 2));
    assert.deepEqual(calendarDates(world), nights.slice(0, 2));
    assert.ok((await ops.open(event)).endsOn < from, "Ends on moves before the deleted night");
    await ops.updateWebsite(event);
    assert.deepEqual(liveNights(world), nights.slice(0, 2));
  });

  it("all future nights of a series that hasn't started: the whole event goes, on Update website", async () => {
    const nights = liveNights(world);
    const res = await ops.deleteNight(event, nights[1], "all");
    assert.equal(res.deleted, true, "ops reports the event deleted, so the screen leaves it");
    assert.equal(res.pending, true, "it is still on the website");
    assert.deepEqual(liveNights(world), nights);
    assert.deepEqual(previewNights(world), []);
    assert.deepEqual(world.google.calendar(), []);
    assert.deepEqual(await ops.list(), [], "not in the events list");

    await ops.publishAll();
    assert.deepEqual(world.sanity.published(), []);
    assert.equal((await world.events().listEvents()).length, 0);
    assert.equal((await world.events().exportAll()).nights.length, 0);
  });

  it("all future nights of a running series: it ends yesterday, past nights stay", async () => {
    const running = await ops.create(
      weeklySeries({ name: "Tuesday Quiz", weekdays: ["tue"], startsOn: daysFromNow(-20), endsOn: daysFromNow(40) }),
    );
    await ops.waitUntilReady(running);
    await ops.updateWebsite(running);
    const quizNights = () =>
      world.sanity
        .published("event")
        .filter((doc) => doc.seriesId === running.slug)
        .map((doc) => doc.date)
        .sort();
    const today = daysFromNow(0);
    const upcoming = quizNights().filter((date) => date >= today);
    assert.ok(upcoming.length > 1);
    await ops.deleteNight(running, upcoming[0], "all");
    await ops.waitUntilReady(running);
    await ops.updateWebsite(running);
    assert.ok(quizNights().every((date) => date < today), "no upcoming quiz nights live");
    assert.equal((await ops.open(running)).endsOn, daysFromNow(-1));
    assert.ok(liveNights(world).length > quizNights().length, "the chess series is untouched");
  });

  it("the whole series: off the preview and calendar now; its pages and ops record go on Update website", async () => {
    const nights = liveNights(world);
    const res = await ops.deleteEvent(event);
    assert.equal(res.pending, true);
    assert.deepEqual(liveNights(world), nights, "still on the website");
    assert.deepEqual(previewNights(world), []);
    assert.deepEqual(world.google.calendar(), []);
    assert.deepEqual(await ops.list(), []);

    await ops.publishAll();
    assert.deepEqual(world.sanity.published(), []);
    assert.deepEqual(world.sanity.drafts(), []);
    assert.equal((await world.events().listEvents()).length, 0);
    assert.equal((await world.events().exportAll()).nights.length, 0);
  });

  it("Restore before Update website: the event is back as it was", async () => {
    const nights = liveNights(world);
    await ops.deleteEvent(event);
    await ops.restore(event);
    assert.deepEqual(previewNights(world), nights);
    assert.equal((await ops.list()).length, 1);
    await ops.waitUntilReady(event);
    assert.deepEqual(calendarDates(world), nights, "calendar entries come back");
    assert.equal(await ops.sees(event), "Live");
  });

  it("discarding the deleted event's drafts brings it back in ops", async () => {
    await ops.deleteEvent(event);
    await ops.discardPreview();
    assert.equal((await ops.list()).length, 1);
    await ops.waitUntilReady(event);
    assert.equal(await ops.sees(event), "Live");
  });

  it("a series that never went live: gone at once, the website is untouched", async () => {
    const draftOnly = await ops.create(weeklySeries({ name: "Tuesday Quiz", weekdays: ["tue"] }));
    await ops.waitUntilReady(draftOnly);
    const liveBefore = world.sanity.published().length;
    const res = await ops.deleteEvent(draftOnly);
    assert.equal(res.pending, false);
    assert.equal(world.sanity.published().length, liveBefore, "the other series stays live");
    assert.ok(
      !world.sanity.drafts().some((doc) => String(doc.title || "").startsWith("Tuesday Quiz")),
      "no preview copy left",
    );
    assert.equal((await world.events().listEvents()).length, 1, "only the live series is left");
  });

  it("one night of an open series: only that night goes, the series stays (#151)", async () => {
    const [first, second] = [addDays(nextWeekday(SATURDAY), 7), addDays(nextWeekday(SATURDAY), 14)];
    const open = await ops.create({
      name: "Gwenda Nights",
      shortDescription: "Something different every time.",
      description: "A night picked by the team.",
      startTime: "20:00",
      endTime: "01:00",
      repeatUnit: "none",
    });
    await ops.addNight(open, first);
    await ops.addNight(open, second);
    await ops.waitUntilReady(open);

    const res = await ops.deleteNight(open, first, "this");
    assert.equal(res.deleted, false, "the series is not deleted");
    await ops.waitUntilReady(open);
    assert.deepEqual((await ops.open(open)).dates.map((row) => row.date), [second]);
    assert.ok(!previewNights(world).includes(first), "off the preview");

    const last = await ops.deleteNight(open, second, "this");
    assert.equal(last.deleted, false, "an open series may have no nights");
    await ops.waitUntilReady(open);
    const left = await ops.open(open);
    assert.equal(left.name, "Gwenda Nights");
    assert.deepEqual(left.dates, []);
    assert.ok((await ops.list()).some((row) => row.id === open.id), "still in the events list");
  });

  it("a one-off special event: off the calendar now, off the website on Update website", async () => {
    // A Saturday, so it never shares a date with the Wednesday series above.
    const date = addDays(nextWeekday(SATURDAY), 7);
    const special = await ops.create({
      name: "Andy Caruso",
      shortDescription: "Vinyl only.",
      description: "The king of disco is back.",
      startTime: "20:00",
      endTime: "01:00",
      startsOn: date,
      repeatUnit: "once",
    });
    await ops.waitUntilReady(special);
    await ops.updateWebsite(special);
    await ops.deleteEvent(special);
    assert.ok(!calendarDates(world).includes(date));
    assert.ok(liveNights(world).includes(date), "still live until Update website");
    await ops.publishAll();
    assert.ok(!liveNights(world).includes(date));
    assert.ok(!world.sanity.published("eventSeries").some((doc) => doc.title === "Andy Caruso"));
  });
});

describe("events: changing the schedule drops nights", () => {
  let world;
  let ops;
  let event;
  beforeEach(async () => {
    world = await createFakeWorld();
    waitForUpdateWebsite(world);
    world.install();
    ops = editor(world);
    event = await ops.create(weeklySeries());
    await ops.waitUntilReady(event);
    await ops.updateWebsite(event);
  });
  afterEach(() => world.restore());

  it("ending the series earlier: dropped nights leave the preview now and the website on Update website", async () => {
    const nights = liveNights(world);
    await ops.edit(event, { endsOn: nights[2] });
    await ops.waitUntilReady(event);
    assert.deepEqual(previewNights(world), nights.slice(0, 3), "preview: only the nights still scheduled");
    assert.deepEqual(liveNights(world), nights, "live site unchanged until Update website");
    assert.deepEqual(calendarDates(world), nights.slice(0, 3), "calendar follows the schedule straight away");
    assert.equal(await ops.sees(event), "Changed");

    await ops.updateWebsite(event);
    assert.deepEqual(liveNights(world), nights.slice(0, 3));
    assert.deepEqual(world.sanity.drafts(), []);
    assert.equal(await ops.sees(event), "Live");
  });

  it("discarding a dropped night's draft: ops marks it removed again", async () => {
    const nights = liveNights(world);
    await ops.edit(event, { endsOn: nights[2] });
    await ops.waitUntilReady(event);
    await ops.discardPreview();
    await ops.waitUntilReady(event);
    assert.deepEqual(previewNights(world), nights.slice(0, 3), "the schedule still excludes the dropped nights");
    assert.equal(await ops.sees(event), "Changed");
  });
});

describe("events: images", () => {
  let world;
  let ops;
  let event;
  beforeEach(async () => {
    world = await createFakeWorld();
    waitForUpdateWebsite(world);
    world.install();
    ops = editor(world);
    event = await ops.create(weeklySeries());
    await ops.waitUntilReady(event);
    await ops.updateWebsite(event);
  });
  afterEach(() => world.restore());

  const seriesImage = (doc) => doc?.heroImage?.asset?._ref || "";

  it("adding a photo: on the preview once ready, live on Update website", async () => {
    const res = await ops.uploadImage(event);
    assert.equal(res.status, 200, JSON.stringify(res.data));
    await ops.waitUntilReady(event);
    const preview = world.sanity.view("previewDrafts").find((doc) => doc._type === "eventSeries");
    assert.ok(seriesImage(preview), "the preview series has the photo");
    assert.equal(seriesImage(world.sanity.published("eventSeries")[0]), "", "the live site doesn't yet");
    assert.equal(await ops.sees(event), "Changed");

    await ops.updateWebsite(event);
    assert.ok(seriesImage(world.sanity.published("eventSeries")[0]), "live after Update website");
    assert.equal(await ops.sees(event), "Live");
  });

  it("replacing the photo puts the new one live", async () => {
    await ops.uploadImage(event, { name: "first.jpg" });
    await ops.waitUntilReady(event);
    await ops.updateWebsite(event);
    const first = seriesImage(world.sanity.published("eventSeries")[0]);
    await ops.uploadImage(event, { name: "second.jpg", bytes: 4096 });
    await ops.waitUntilReady(event);
    await ops.updateWebsite(event);
    const second = seriesImage(world.sanity.published("eventSeries")[0]);
    assert.ok(second && second !== first, "a different photo is live");
  });

  it("removing the photo takes it off the website on Update website", async () => {
    await ops.uploadImage(event);
    await ops.waitUntilReady(event);
    await ops.updateWebsite(event);
    await ops.removeImage(event);
    await ops.waitUntilReady(event);
    await ops.updateWebsite(event);
    assert.equal(seriesImage(world.sanity.published("eventSeries")[0]), "");
    assert.equal(await ops.sees(event), "Live");
  });

  it("a night's own photo shows on that night only", async () => {
    const [first, second] = liveNights(world);
    const res = await ops.uploadImage(event, { name: "guest.jpg", date: second });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    await ops.waitUntilReady(event);
    await ops.updateWebsite(event);
    const byDate = new Map(world.sanity.published("event").map((doc) => [doc.date, doc]));
    assert.ok(byDate.get(second).heroImage?.asset?._ref, "the night has its own photo");
    assert.ok(!byDate.get(first).heroImage?.asset?._ref, "other nights don't");
  });

  it("refuses files that aren't images, and images over 20 MB", async () => {
    const pdf = await ops.uploadImage(event, { name: "menu.pdf", type: "application/pdf" });
    assert.equal(pdf.status, 400);
    assert.match(pdf.data.error, /JPEG, PNG, WebP, or GIF/);
    const huge = await ops.uploadImage(event, { bytes: 20 * 1024 * 1024 + 1 });
    assert.equal(huge.status, 400);
    assert.match(huge.data.error, /20MB/);
  });

  it("a photo goes straight to Sanity: the event points at that asset", async () => {
    const res = await ops.uploadImage(event, { name: "flyer.jpg" });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    const assets = world.sanity.view("raw").filter((doc) => doc._type === "sanity.imageAsset");
    assert.equal(assets.length, 1, "uploaded before any staging");
    const { mainImage } = await ops.open(event);
    assert.equal(mainImage.asset, assets[0]._id);
    assert.match(mainImage.url, /^https:\/\/cdn\.sanity\.io\/images\//, "ops shows it from the Sanity CDN");

    await ops.waitUntilReady(event);
    await ops.updateWebsite(event);
    assert.equal(seriesImage(world.sanity.published("eventSeries")[0]), assets[0]._id, "the website shows that asset");
  });

  it("the same photo on the series and a night is one asset", async () => {
    const night = liveNights(world)[1];
    await ops.uploadImage(event, { name: "a.jpg" });
    await ops.uploadImage(event, { name: "b.jpg", date: night });
    const assets = world.sanity.view("raw").filter((doc) => doc._type === "sanity.imageAsset");
    assert.equal(assets.length, 1);
    const opened = await ops.open(event);
    assert.equal(opened.mainImage.asset, assets[0]._id);
    assert.equal(opened.dates.find((row) => row.date === night).overrides.image.asset, assets[0]._id);
  });

});

describe("events: gallery", () => {
  let world;
  let ops;
  let event;
  beforeEach(async () => {
    world = await createFakeWorld();
    waitForUpdateWebsite(world);
    world.install();
    ops = editor(world);
    event = await ops.create(weeklySeries());
    await ops.waitUntilReady(event);
    await ops.updateWebsite(event);
  });
  afterEach(() => world.restore());

  /** The series gallery on the live site: [key, date] pairs, as shown. */
  const liveGallery = () =>
    (world.sanity.published("eventSeries")[0]?.gallery || []).map((image) => [image._key, image.date || ""]);

  it("a photo goes straight to Sanity, and ops shows it from there", async () => {
    const photo = await ops.addGalleryPhoto(event, { name: "bar.jpg" });
    assert.ok(world.sanity.view("raw").some((doc) => doc._id === photo.asset), "in Sanity before any staging");
    assert.match(photo.url, /^https:\/\/cdn\.sanity\.io\/images\//);
    assert.deepEqual((await ops.open(event)).gallery.map((item) => item.key), [photo.key]);
  });

  it("series and night photos: newest first, the night's marked with its date, live on Update website", async () => {
    const night = liveNights(world)[1];
    const series = await ops.addGalleryPhoto(event, { name: "bar.jpg" });
    const ofNight = await ops.addGalleryPhoto(event, { date: night, name: "crowd.jpg" });
    await ops.waitUntilReady(event);
    assert.deepEqual(liveGallery(), [], "the website waits for Update website");
    assert.equal(await ops.sees(event), "Changed");

    await ops.updateWebsite(event);
    assert.deepEqual(liveGallery(), [
      [ofNight.key, night],
      [series.key, ""],
    ]);
    assert.equal(await ops.sees(event), "Live");
  });

  it("removing a photo takes it off on Update website", async () => {
    const photo = await ops.addGalleryPhoto(event, { name: "gone.jpg" });
    const kept = await ops.addGalleryPhoto(event, { name: "kept.jpg" });
    await ops.waitUntilReady(event);
    await ops.updateWebsite(event);
    await ops.removeGalleryPhoto(event, photo);
    await ops.waitUntilReady(event);
    assert.equal(await ops.sees(event), "Changed");
    await ops.updateWebsite(event);
    assert.deepEqual(liveGallery(), [[kept.key, ""]]);
  });

  it("many photos at once: all live after one Update website", async () => {
    for (let n = 0; n < 12; n += 1) await ops.addGalleryPhoto(event, { name: `photo-${n}.jpg` });
    await ops.waitUntilReady(event);
    await ops.updateWebsite(event);
    assert.equal(liveGallery().length, 12);
  });

  it("the same photo twice is in the gallery once", async () => {
    await ops.addGalleryPhoto(event, { name: "a.jpg" });
    await ops.addGalleryPhoto(event, { name: "a.jpg" });
    assert.equal((await ops.open(event)).gallery.length, 1);
  });

  it("refuses a night date that isn't a date", async () => {
    await ops.addGalleryPhoto(event, { date: "soon", status: 400 });
  });
});

describe("events: a pop-up kitchen's logo and Instagram (#296)", () => {
  let world;
  let ops;
  let kitchen;
  beforeEach(async () => {
    world = await createFakeWorld();
    waitForUpdateWebsite(world);
    world.install();
    ops = editor(world);
    kitchen = await ops.create(
      weeklySeries({
        name: "Chez Pickle",
        category: "popup",
        weekdays: ["thu"],
        startsOn: nextWeekday(4),
        pageUrl: "@chezpickle",
      }),
    );
    await ops.waitUntilReady(kitchen);
    await ops.updateWebsite(kitchen);
  });
  afterEach(() => world.restore());

  const liveSeries = (title = "Chez Pickle") =>
    world.sanity.published("eventSeries").find((doc) => doc.title === title);
  const liveLogo = (title) => liveSeries(title)?.logo?.asset?._ref || "";

  it("its Instagram is the event's link, on its series on the website", async () => {
    assert.equal(liveSeries().pageUrl, "https://www.instagram.com/chezpickle/");
  });

  it("defaults its OpenTable campaign from the slug and publishes edits to the website", async () => {
    assert.equal((await ops.open(kitchen)).bookingCampaign, "chezpickle");
    assert.equal(liveSeries().bookingCampaign, "chezpickle");
    await ops.edit(kitchen, { bookingCampaign: "winter-pickle" });
    await ops.waitUntilReady(kitchen);
    await ops.updateWebsite(kitchen);
    assert.equal((await ops.open(kitchen)).bookingCampaign, "winterpickle");
    assert.equal(liveSeries().bookingCampaign, "winterpickle");
  });

  it("adding a logo: straight to Sanity, shown in ops, live on Update website", async () => {
    const res = await ops.uploadLogo(kitchen);
    assert.equal(res.status, 200, JSON.stringify(res.data));
    const assets = world.sanity.view("raw").filter((doc) => doc._type === "sanity.imageAsset");
    assert.equal(assets.length, 1, "uploaded before any staging");
    const { logo, mainImage } = await ops.open(kitchen);
    assert.equal(logo.asset, assets[0]._id);
    assert.match(logo.url, /^https:\/\/cdn\.sanity\.io\/images\//, "ops shows it from the Sanity CDN");
    assert.equal(mainImage, null, "the logo isn't its picture");

    await ops.waitUntilReady(kitchen);
    assert.equal(liveLogo(), "", "the live site waits for Update website");
    assert.equal(await ops.sees(kitchen), "Changed");
    await ops.updateWebsite(kitchen);
    assert.equal(liveLogo(), assets[0]._id);
    assert.equal(liveSeries().heroImage, undefined, "nor on the website");
    assert.equal(await ops.sees(kitchen), "Live");
  });

  it("replacing the logo puts the new one live", async () => {
    await ops.uploadLogo(kitchen, { fill: 1 });
    await ops.waitUntilReady(kitchen);
    await ops.updateWebsite(kitchen);
    const first = liveLogo();
    await ops.uploadLogo(kitchen, { fill: 2 });
    await ops.waitUntilReady(kitchen);
    await ops.updateWebsite(kitchen);
    assert.ok(liveLogo() && liveLogo() !== first, "a different logo is live");
  });

  it("removing the logo takes it off the website on Update website", async () => {
    await ops.uploadLogo(kitchen);
    await ops.waitUntilReady(kitchen);
    await ops.updateWebsite(kitchen);
    const event = await ops.removeLogo(kitchen);
    assert.equal(event.logo, null);
    await ops.waitUntilReady(kitchen);
    await ops.updateWebsite(kitchen);
    assert.equal(liveLogo(), "");
    assert.equal(await ops.sees(kitchen), "Live");
  });

  it("refuses files that aren't images", async () => {
    const pdf = await ops.uploadLogo(kitchen, { name: "logo.pdf", type: "application/pdf" });
    assert.equal(pdf.status, 400);
    assert.match(pdf.data.error, /JPEG, PNG, WebP, or GIF/);
  });

  it("only a pop-up kitchen's logo goes on the website", async () => {
    await ops.uploadLogo(kitchen);
    const night = await ops.edit(kitchen, { category: "event" });
    assert.ok(night.logo, "ops keeps it, should it be a pop-up kitchen again");
    await ops.waitUntilReady(kitchen);
    await ops.updateWebsite(kitchen);
    assert.equal(liveLogo(), "");
  });
});

describe("events: the Drive copy for collaborators", () => {
  let world;
  let ops;
  let event;
  beforeEach(async () => {
    world = await createFakeWorld();
    waitForUpdateWebsite(world);
    world.install();
    ops = editor(world);
    event = await ops.create(weeklySeries());
  });
  afterEach(() => world.restore());

  /** The event's "website images" folder, and what's in it (not binned). */
  async function websiteImages() {
    const { driveFolderId } = await ops.open(event);
    const folder = [...world.google.driveFiles.values()].find(
      (file) => file.name === "website images" && file.parents.includes(driveFolderId) && !file.trashed,
    );
    const files = folder
      ? [...world.google.driveFiles.values()].filter((file) => file.parents.includes(folder.id) && !file.trashed)
      : [];
    return { folder, files };
  }
  const tags = (files) => files.map((file) => file.appProperties?.opsImage || "").sort();

  it("copies the main image, a night's flyer and gallery photos, once", async () => {
    const night = (await ops.open(event)).dates[1].date;
    await ops.uploadImage(event, { name: "hero.jpg" });
    await ops.uploadImage(event, { name: "guest.jpg", date: night, bytes: 3000 });
    const photo = await ops.addGalleryPhoto(event, { name: "crowd.jpg", date: night });
    const opened = await ops.open(event);

    const first = await ops.copyToDrive();
    assert.equal(first.copied, 3);
    const { files } = await websiteImages();
    assert.deepEqual(tags(files), [
      `flyer:${night}:${opened.dates.find((row) => row.date === night).overrides.image.asset}`,
      `gallery:${night}:${photo.asset}`,
      `hero::${opened.mainImage.asset}`,
    ]);
    assert.ok(files.some((file) => file.name.startsWith("hero - ")), "named for people, not ids");

    const again = await ops.copyToDrive();
    assert.equal(again.behind, 0, "nothing to do when nothing changed");
  });

  it("a photo taken off in ops goes to the Drive bin", async () => {
    const gone = await ops.addGalleryPhoto(event, { name: "gone.jpg" });
    await ops.addGalleryPhoto(event, { name: "kept.jpg" });
    await ops.copyToDrive();
    await ops.removeGalleryPhoto(event, gone);
    const run = await ops.copyToDrive();
    assert.equal(run.binned, 1);
    const { files } = await websiteImages();
    assert.equal(files.length, 1);
    assert.ok(!tags(files).some((tag) => tag.endsWith(gone.asset)));
  });

  it("leaves files people put in the folder by hand", async () => {
    await ops.addGalleryPhoto(event, { name: "a.jpg" });
    await ops.copyToDrive();
    const { folder } = await websiteImages();
    world.google.driveFiles.set("by-hand", { id: "by-hand", name: "poster.png", mimeType: "image/png", parents: [folder.id] });
    await ops.addGalleryPhoto(event, { name: "b.jpg" });
    await ops.copyToDrive();
    assert.ok(!world.google.driveFiles.get("by-hand").trashed);
  });

  it("a gallery photo that came from Drive moves in, rather than being copied again", async () => {
    // As the backfill leaves it: the original in the old gallery folder, the photo in ops.
    const { driveFolderId } = await ops.open(event);
    world.google.driveFiles.set("old-gallery", { id: "old-gallery", name: "gallery", mimeType: "application/vnd.google-apps.folder", parents: [driveFolderId] });
    world.google.driveFiles.set("original", { id: "original", name: "IMG_1.jpg", mimeType: "image/jpeg", parents: ["old-gallery"] });
    const asset = "image-0a1b2c3d4e5f60718293a4b5c6d7e8f901234567-800x600-jpg";
    await world.events().update(event.id, {
      gallery: [{ key: "original", asset, date: "", added: "", source: "drive:original" }],
    });
    const run = await ops.copyToDrive();
    assert.equal(run.copied, 1);
    const { folder, files } = await websiteImages();
    assert.deepEqual(files.map((file) => file.id), ["original"], "the original, no second copy");
    assert.deepEqual(world.google.driveFiles.get("original").parents, [folder.id]);
    assert.deepEqual(tags(files), [`gallery::${asset}`]);
  });

  it("a row pointing at another environment's folder gets one of its own, then its copies", async () => {
    // The dev clone copies rows from production, Drive folder id included.
    world.google.driveFiles.set("other-series", { id: "other-series", name: "Series", mimeType: "application/vnd.google-apps.folder", parents: ["other-root"] });
    await world.events().update(event.id, { driveFolderId: "other-series" });
    await ops.addGalleryPhoto(event, { name: "mine.jpg" });
    await ops.copyToDrive();
    const { driveFolderId } = await ops.open(event);
    assert.notEqual(driveFolderId, "other-series");
    assert.ok(world.google.eventFolders().some((folder) => folder.id === driveFolderId), "under this environment's root");
    await ops.copyToDrive();
    assert.equal((await websiteImages()).files.length, 1);
    assert.ok(![...world.google.driveFiles.values()].some((file) => file.parents.includes("other-series")), "nothing in theirs");
  });

  it("more photos than one run copies: they all get there", async () => {
    for (let n = 0; n < 24; n += 1) await ops.addGalleryPhoto(event, { name: `photo-${n}.jpg` });
    const runs = [];
    for (let n = 0; n < 5; n += 1) {
      const run = await ops.copyToDrive();
      runs.push(run.copied);
      if (!run.behind) break;
    }
    assert.ok(runs[0] < 24, "more than one run");
    assert.equal((await websiteImages()).files.length, 24);
  });
});

describe("events: Google Calendar", () => {
  let world;
  let ops;
  let event;
  beforeEach(async () => {
    world = await createFakeWorld();
    waitForUpdateWebsite(world);
    world.install();
    ops = editor(world);
    event = await ops.create(weeklySeries());
    await ops.waitUntilReady(event);
  });
  afterEach(() => world.restore());

  it("new times reach every night's calendar entry", async () => {
    await ops.edit(event, { startTime: "18:30", endTime: "22:30" });
    await ops.waitUntilReady(event);
    const starts = world.google.calendar().map((entry) => entry.start?.dateTime || "");
    assert.ok(starts.length > 0);
    assert.ok(starts.every((start) => start.slice(11, 16) === "18:30"), starts.join(", "));
  });

  it("an entry deleted by hand in Google Calendar comes back with Sync calendar", async () => {
    const [victim] = world.google.calendar();
    const date = (victim.start?.dateTime || victim.start?.date).slice(0, 10);
    world.google.calendarEvents.delete(victim.id);
    await ops.syncCalendar(event);
    assert.ok(calendarDates(world).includes(date));
    assert.equal(calendarDates(world).length, new Set(calendarDates(world)).size, "no duplicates");
  });

  it("syncing twice changes nothing", async () => {
    const before = world.google.calendar().map((entry) => entry.id).sort();
    await ops.syncCalendar(event);
    await ops.syncCalendar(event);
    assert.deepEqual(world.google.calendar().map((entry) => entry.id).sort(), before);
  });
});

describe("events: the website follows a save", () => {
  let world;
  let ops;
  beforeEach(async () => {
    world = await createFakeWorld();
    world.install();
    ops = editor(world);
  });
  afterEach(() => world.restore());

  /** What the editor's header says while the job is at work, and after. */
  const seesWhile = async (event, job) => eventHeaderFlag((await ops.open(event)).publish, false, { job }).label;

  it("a new series: saved, then on the website with nobody pressing Update website", async () => {
    const event = await ops.create(weeklySeries());
    assert.equal(world.sanity.published().length, 0, "the save itself only stores it");
    assert.equal(await seesWhile(event, "waiting"), "Updating");

    await ops.waitUntilReady(event);
    const nights = (await world.events().exportAll()).nights.map((night) => night.date).sort();
    assert.ok(nights.length >= 8);
    assert.deepEqual(liveNights(world), nights, "every night is on the website");
    assert.equal(world.sanity.published("eventSeries")[0].title, "Negroni Chess Society");
    assert.deepEqual(world.sanity.drafts(), [], "no drafts left behind");
    assert.equal(world.google.calendar().length, nights.length);
    assert.equal(await ops.sees(event), "Live");
    assert.deepEqual((await ops.cronStep()), { ok: true, idle: true }, "nothing left to do");
  });

  it("an edit to a live series reaches the website by itself", async () => {
    const event = await ops.create(weeklySeries());
    await ops.waitUntilReady(event);
    await ops.edit(event, { shortDescription: "Chess, negronis, the canal." });
    assert.equal(world.sanity.published("eventSeries")[0].shortDescription, "Chess by the canal.", "not during the save");
    await ops.waitUntilReady(event);
    assert.equal(world.sanity.published("eventSeries")[0].shortDescription, "Chess, negronis, the canal.");
    assert.equal(await ops.sees(event), "Live");
    assert.deepEqual(world.sanity.drafts(), []);
  });

  it("with nobody in ops, the cron's steps put it on the website", async () => {
    const event = await ops.create(weeklySeries());
    for (let step = 0; step < 40 && !(await ops.cronStep()).idle; step += 1);
    assert.ok(liveNights(world).length >= 8);
    assert.equal(await ops.sees(event), "Live");
  });

  it("a long series goes a few nights a step: no request does it all", async () => {
    // Every night from tomorrow, with no end: nights run to 12 weeks from today
    // (HORIZON_DAYS), so there are 84 whatever day this runs. Starting on the
    // next Wednesday instead would leave 78 to 84, depending on the weekday.
    const event = await ops.create(
      weeklySeries({ name: "Happy Hour", repeatUnit: "day", weekdays: [], startsOn: daysFromNow(1), endsOn: "" }),
    );
    const total = (await world.events().exportAll()).nights.length;
    assert.equal(total, 84, "a night a day for 12 weeks");
    let steps = 0;
    for (; steps < 60; steps += 1) {
      const before = { drafts: world.sanity.drafts("event").length, live: liveNights(world).length };
      const result = await ops.jobStep(event);
      assert.equal(result.failed || "", "");
      assert.ok(world.sanity.drafts("event").length - before.drafts <= 12, "at most 12 nights staged in a step");
      assert.ok(liveNights(world).length - before.live <= 20, "at most 20 documents put live in a step");
      if (result.done) break;
    }
    assert.ok(steps < 60, "it finishes");
    assert.ok(steps > 10, `many short steps, got ${steps + 1}`);
    assert.equal(liveNights(world).length, total, "every night is on the website");
    assert.deepEqual(world.sanity.drafts(), []);
    assert.equal(await ops.sees(event), "Live");
  });

  it("ending a series takes its nights off the website by itself; the series stays in ops", async () => {
    const event = await ops.create(weeklySeries());
    await ops.waitUntilReady(event);
    const nights = liveNights(world);
    await ops.edit(event, { endsOn: nights[2] });
    await ops.waitUntilReady(event);
    assert.deepEqual(liveNights(world), nights.slice(0, 3));
    assert.deepEqual(world.sanity.drafts(), []);
    assert.equal((await world.events().listEvents()).length, 1);
    assert.equal(await ops.sees(event), "Live");
  });

  it("with the settings unreadable nothing goes on the website; it goes once they can be read again", async () => {
    const event = await ops.create(weeklySeries());
    const outage = settingsUnreadable(world);
    // Whether saves go on the website by themselves is a setting: it may say "off".
    for (let step = 0; step < 20; step += 1) {
      const result = await ops.jobStep(event);
      assert.equal(result.failed || "", "", "waiting is not a failure staff have to retry");
      if (result.done) break;
    }
    assert.equal(world.sanity.published().length, 0, "nothing was put on the website without knowing the setting");
    assert.ok(previewNights(world).length >= 8, "the preview is still brought up to date");
    outage.stop();

    await ops.waitUntilReady(event);
    assert.ok(liveNights(world).length >= 8, "the next pass puts it on the website");
    assert.equal(await ops.sees(event), "Live");
  });

  it("turned off, it stays off while the settings can't be read", async () => {
    waitForUpdateWebsite(world);
    const event = await ops.create(weeklySeries());
    const outage = settingsUnreadable(world);
    for (let step = 0; step < 20 && !(await ops.jobStep(event)).done; step += 1);
    outage.stop();
    assert.equal(world.sanity.published().length, 0, "it still waits for Update website");
  });

  it("an event that isn't ready (no description) is saved, stays off the website, and says why", async () => {
    const event = await ops.create(weeklySeries({ description: "", shortDescription: "" }));
    let result;
    for (let step = 0; step < 20; step += 1) {
      result = await ops.jobStep(event);
      if (result.failed || result.done) break;
    }
    assert.match(result.failed, /Description is required/);
    assert.equal(world.sanity.published().length, 0);
    // Once it has one, the next save sends it on its way.
    await ops.edit(event, { description: "Boards out, negronis poured." });
    await ops.waitUntilReady(event);
    assert.ok(liveNights(world).length >= 8);
  });

  it("the website refusing a change is a failure staff can retry, not a loop", async () => {
    const event = await ops.create(weeklySeries());
    await ops.waitUntilReady(event);
    await ops.edit(event, { shortDescription: "Chess, negronis, the canal." });
    const failing = refusePublishing("Sanity is having a moment.");
    let result;
    for (let step = 0; step < 20; step += 1) {
      result = await ops.jobStep(event);
      if (result.failed || result.done) break;
    }
    assert.match(result.failed, /Sanity is having a moment/);
    assert.equal(world.sanity.published("eventSeries")[0].shortDescription, "Chess by the canal.");
    assert.deepEqual(await ops.cronStep(), { ok: true, idle: true }, "not retried in a loop");
    assert.equal(await seesWhile(event, "failed"), "Failed");
    failing.stop();

    // Try again, or the Update website button: either gets it there.
    for (let step = 0, next = await ops.retryJob(event); step < 20 && !next.done; step += 1) next = await ops.jobStep(event);
    assert.equal(world.sanity.published("eventSeries")[0].shortDescription, "Chess, negronis, the canal.");
    assert.equal(await ops.sees(event), "Live");
  });

  it("a deleted event still waits on the Website page, where it can be restored", async () => {
    const event = await ops.create(weeklySeries());
    await ops.waitUntilReady(event);
    const nights = liveNights(world);
    await ops.deleteEvent(event);
    assert.deepEqual(await ops.cronStep(), { ok: true, idle: true });
    assert.deepEqual(liveNights(world), nights, "still on the website");
    await ops.restore(event);
    await ops.waitUntilReady(event);
    assert.deepEqual(liveNights(world), nights);
    assert.equal(await ops.sees(event), "Live");
  });

  it("a series waiting for dates goes on the website as that, once", async () => {
    const event = await ops.create(weeklySeries({ name: "The Jazz Room", repeatUnit: "none", weekdays: [], startsOn: "", endsOn: "" }));
    await ops.waitUntilReady(event);
    const [series] = world.sanity.published("eventSeries");
    assert.equal(series.title, "The Jazz Room");
    assert.equal(series.datesPending, true);
    assert.deepEqual(await ops.cronStep(), { ok: true, idle: true });
  });
});
