import { test } from "vitest";
import assert from "node:assert/strict";
import { normalizePageUrl } from "./event-store.js";
import { checkedAccentColor } from "./accent-color.js";
import { checkedBookingCampaign } from "./event-model.js";
import {
  occurrenceHash,
  plainToEventDescription,
  recurrenceLabel,
  resolveOccurrenceContent,
  seriesAwaitingDates,
  seriesDescriptionForPublish,
  seriesScheduleMode,
  seriesShortDescriptionForPublish,
  sanityEventDocument,
  sanitySeriesDocument,
  occurrencePayload,
  publishedAccentColor,
  publishedBookingCampaign,
  publishedLogo,
  stableHeroFraming,
  stableImageRef,
  titleOverrideEchoesSeries,
  titleOverrideForSave,
} from "./event-content.js";

test("page link is an optional http address", () => {
  assert.equal(normalizePageUrl(""), "");
  assert.equal(
    normalizePageUrl("https://partiful.com/e/example"),
    "https://partiful.com/e/example",
  );
  assert.equal(normalizePageUrl("partiful.com/e/x"), "https://partiful.com/e/x");
  assert.equal(normalizePageUrl("@dj.someone"), "https://www.instagram.com/dj.someone/");
  assert.throws(() => normalizePageUrl("not a link"), /website address/);
  assert.throws(() => normalizePageUrl("ftp://example.com"), /website address/);
});

test("publishes event-specific ticket times", () => {
  const document = sanityEventDocument({
    slug: "gwenda-nights-2026-09-26",
    title: "Gwenda Nights",
    date: "2026-09-26",
    description: "Saturday nights.",
    offer: "Guest offer",
    seriesId: "gwenda-nights",
    recurrence: "Every week on Saturday",
    time: "From 4pm",
    startTime: "16:00",
    endTime: "01:30",
  });

  assert.equal(document.ticketStart, "16:00");
  assert.equal(document.ticketEnd, "01:30");
  assert.equal(
    sanityEventDocument({
      slug: "amo-mas-2026-10-18",
      title: "Amo más",
      date: "2026-10-18",
      description: "From four.",
      seriesId: "amo-mas",
      pageUrl: "https://partiful.com/e/example",
    }).pageUrl,
    "https://partiful.com/e/example",
  );
  assert.equal(
    sanityEventDocument({
      slug: "amo-mas-2026-10-18",
      title: "Amo más",
      date: "2026-10-18",
      description: "From four.",
      seriesId: "amo-mas",
    }).pageUrl,
    "",
  );
  assert.equal(
    sanityEventDocument({
      slug: "amo-mas-2026-10-18",
      title: "Amo más",
      date: "2026-10-18",
      description: "From four.",
      seriesId: "amo-mas",
      startTime: "16:00",
    }).ticketEnd,
    "",
  );
  assert.equal(document.time, "From 4pm");
  assert.equal(document.offer, "Guest offer");
});

test("series template is a first-class sanity document", () => {
  const document = sanitySeriesDocument({
    slug: "gwenda-nights",
    title: "Gwenda Nights",
    description: "Saturday nights by the water.",
    schedule: "manual",
  });
  assert.equal(document._type, "eventSeries");
  assert.equal(document._id, "series-gwenda-nights");
  assert.equal(document.schedule, "manual");
  assert.equal(document.slug.current, "gwenda-nights");
  assert.equal("formerSlugs" in document, false);
});

test("a series carries the event's link, for a page with no night to carry it", () => {
  const base = { slug: "hire-gwenda", title: "Hire Gwenda", datesPending: true };
  assert.equal(
    sanitySeriesDocument({ ...base, pageUrl: " https://gwenda.co.uk/contact/party " }).pageUrl,
    "https://gwenda.co.uk/contact/party",
  );
  // Left off when there is none, so series without a link stay unchanged
  assert.equal("pageUrl" in sanitySeriesDocument(base), false);
  assert.equal("pageUrl" in sanitySeriesDocument({ ...base, pageUrl: "" }), false);
});

test("a series lists its former web addresses for the website to redirect", () => {
  const document = sanitySeriesDocument({
    slug: "gwenda-nights",
    title: "Gwenda Nights",
    formerSlugs: ["gwenda-saturdays", "gwenda-nights", ""],
  });
  assert.deepEqual(document.formerSlugs, ["gwenda-saturdays"]);
});

test("title override is blank when it only echoes the series name", () => {
  assert.equal(titleOverrideForSave("Negroni Sessions", "Negroni Sessions"), "");
  assert.equal(titleOverrideForSave("Negroni Sessions", "negroni sessions"), "");
  assert.equal(
    titleOverrideForSave("Negroni Sessions", "The Bohemianauts"),
    "The Bohemianauts",
  );
  assert.equal(titleOverrideEchoesSeries("Negroni Night", "Negroni Night"), true);
  assert.equal(
    titleOverrideEchoesSeries("Negroni Night", "Negroni Sessions"),
    false,
  );
});

test("ticket times affect the occurrence snapshot", () => {
  const event = {
    name: "Gwenda Nights",
    slug: "gwenda-nights",
    startTime: "16:00",
    endTime: "01:30",
  };

  assert.notEqual(
    occurrenceHash(event, "2026-09-26"),
    occurrenceHash({ ...event, endTime: "02:00" }, "2026-09-26"),
  );
});

test("hero framing changes affect the occurrence snapshot", () => {
  const event = {
    name: "Gwenda Nights",
    slug: "gwenda-nights",
    mainImage: { url: "https://example.com/flyer.jpg" },
    heroCrops: null,
  };

  assert.notEqual(
    occurrenceHash(event, "2026-09-26"),
    occurrenceHash(
      {
        ...event,
        heroCrops: {
          crop: { left: 0, top: 0.2, right: 0, bottom: 0 },
          hotspot: { x: 0.5, y: 0.8, width: 0.2, height: 0.2 },
        },
      },
      "2026-09-26",
    ),
  );
});

test("a photo's fingerprint is its Sanity asset (#183)", () => {
  const asset = "image-0a1b2c3d4e5f60718293a4b5c6d7e8f901234567-800x600-jpg";
  assert.equal(stableImageRef({ asset, url: "https://cdn.sanity.io/x.jpg?w=400" }), `asset:${asset}`);
  assert.equal(stableImageRef(null), "");
});

test("occurrence hash ignores hero crop key order", () => {
  const framing = {
    crop: { left: 0, top: 0.12, right: 0, bottom: 0.4 },
    hotspot: { x: 0.5, y: 0.4, width: 0.2, height: 0.2 },
  };
  const event = {
    name: "Gwenda Nights",
    slug: "gwenda-nights",
    mainImage: { name: "flyer.jpg", url: "https://example.com/flyer.jpg" },
    heroCrops: framing,
  };
  assert.equal(
    occurrenceHash(event, "2026-09-26"),
    occurrenceHash(
      { ...event, heroCrops: { hotspot: framing.hotspot, crop: framing.crop } },
      "2026-09-26",
    ),
  );
  assert.deepEqual(
    stableHeroFraming({ hotspot: framing.hotspot, crop: framing.crop }),
    stableHeroFraming(framing),
  );
});

test("publishState stays current when image URL tokens rotate", async () => {
  const { publishState } = await import("./event-store.js");
  const framing = {
    crop: { left: 0, top: 0.12, right: 0, bottom: 0.4 },
    hotspot: { x: 0.5, y: 0.4, width: 0.2, height: 0.2 },
  };
  const event = {
    name: "Gwenda Nights",
    slug: "gwenda-nights",
    description: "Sat",
    startTime: "17:00",
    endTime: "01:00",
    startsOn: "2026-09-26",
    endsOn: "2026-09-26",
    repeatUnit: "none",
    skippedDates: [],
    extraDates: [],
    mainImage: {
      name: "flyer.jpg",
      url: "https://files.example.com/user_files/flyer.jpg?token=aaa",
    },
    heroCrops: framing,
  };
  const hash = occurrenceHash(event, "2026-09-26");
  const dates = [
    {
      id: "1",
      date: "2026-09-26",
      sanityId: "drafts.x",
      overrides: {},
      snapshots: { preview: { hash, at: "2026-09-22T00:00:00.000Z" } },
    },
  ];
  const rotated = {
    ...event,
    mainImage: {
      name: "flyer.jpg",
      url: "https://files.example.com/user_files/flyer.jpg?token=zzz",
    },
  };
  assert.equal(publishState(rotated, dates, "2026-09-22").preview, "current");
});

test("publishState stays current for night title overrides (mapEvent shape)", async () => {
  const { publishState } = await import("./event-store.js");
  // mapEvent calls publishState(event, dates) before attaching dates to event.
  const event = {
    name: "Gwenda Nights",
    slug: "gwenda-nights",
    description: "Saturday nights.",
    startTime: "17:00",
    endTime: "23:00",
    startsOn: "2026-10-10",
    endsOn: "",
    repeatUnit: "none",
    skippedDates: [],
    extraDates: [],
    mainImage: { name: "series.png", url: "https://example.com/series.png" },
    heroCrops: null,
  };
  const row = {
    id: "118",
    date: "2026-10-10",
    sanityId: "event-gwenda-nights-2026-10-10",
    overrides: {
      name: "Vbrave Vinyl Session",
      description: "Vinyl until late.",
      startTime: "17:00",
      endTime: "01:00",
      image: { name: "vbrave.png", url: "https://example.com/vbrave.png" },
    },
    isSpecialEdition: false,
  };
  // Publish stores the hash against the occurrence row (with overrides).
  const hash = occurrenceHash({ ...event, dates: [row] }, row);
  const dates = [{ ...row, snapshots: { preview: { hash, at: "now" } } }];
  assert.equal(publishState(event, dates, "2026-09-22").preview, "current");
});

test("resolves a special edition over the regular series content", () => {
  const event = {
    name: "Jazz night",
    artist: "House band",
    offer: "Free entry",
    description: "Every Wednesday.",
    mainImage: { name: "regular.jpg", url: "https://example.com/regular.jpg" },
  };
  const occurrence = {
    date: "2026-09-30",
    overrides: {
      artist: "Guest Quartet",
      offer: "£8 after 9pm",
      description: "A guest set and late jam.",
      image: { name: "guest.jpg", url: "https://example.com/guest.jpg" },
    },
  };

  assert.deepEqual(resolveOccurrenceContent(event, occurrence), {
    title: "Jazz night",
    artist: "Guest Quartet",
    offer: "£8 after 9pm",
    pageUrl: "",
    description: "A guest set and late jam.",
    shortDescription: "",
    time: "",
    startTime: "",
    endTime: "",
    nightSchedule: [],
    operationsNotes: "",
    imageLinks: [],
    image: occurrence.overrides.image,
    isSpecialEdition: true,
  });
  assert.notEqual(
    occurrenceHash(event, occurrence),
    occurrenceHash(event, {
      ...occurrence,
      overrides: { artist: "Another guest" },
    }),
  );
});

test("a flyer image alone is not a special guest night", () => {
  const event = {
    name: "Gwenda Radio",
    artist: "",
    description: "Sunday afternoons.",
    mainImage: null,
  };
  const occurrence = {
    date: "2026-09-27",
    overrides: {
      artist: "",
      image: { name: "radio.jpg", url: "https://example.com/radio.jpg" },
    },
  };

  const content = resolveOccurrenceContent(event, occurrence);
  assert.equal(content.isSpecialEdition, false);
  assert.equal(content.image?.name, "radio.jpg");
});

test("a one-off can publish from the night description", () => {
  const event = {
    repeatUnit: "once",
    description: "",
    shortDescription: "",
    dates: [
      {
        overrides: {
          description: "Some event",
          shortDescription: "Some event",
        },
      },
    ],
  };
  assert.equal(seriesDescriptionForPublish(event), "Some event");
  assert.equal(seriesShortDescriptionForPublish(event), "Some event");
  assert.equal(
    seriesDescriptionForPublish({ ...event, description: "Series copy" }),
    "Series copy",
  );
  assert.equal(
    seriesDescriptionForPublish({ repeatUnit: "week", description: "", dates: event.dates }),
    "",
  );
  assert.equal(
    resolveOccurrenceContent(
      { ...event, shortDescription: "Some event test" },
      event.dates[0],
    ).shortDescription,
    "Some event test",
  );
  assert.equal(
    resolveOccurrenceContent(event, event.dates[0]).shortDescription,
    "Some event",
  );
});

test("a one-off edit marks the preview stale", async () => {
  const { publishState } = await import("./event-store.js");
  const event = {
    name: "Amos Mas",
    slug: "amos-mas",
    repeatUnit: "once",
    description: "Some event",
    shortDescription: "Some event",
    startsOn: "2026-10-18",
    endsOn: "",
    skippedDates: [],
    extraDates: [],
    replacesSeries: "",
  };
  const row = {
    id: "18",
    date: "2026-10-18",
    sanityId: "event-amos-mas-2026-10-18",
    overrides: {
      description: "Some event",
      shortDescription: "Some event",
    },
  };
  const hash = occurrenceHash({ ...event, dates: [row] }, row);
  const dates = [{ ...row, snapshots: { preview: { hash, at: "now" } } }];
  assert.equal(publishState(event, dates, "2026-09-23").preview, "current");
  assert.equal(
    publishState(
      { ...event, shortDescription: "Some event test" },
      dates,
      "2026-09-23",
    ).preview,
    "stale",
  );
  assert.equal(
    publishState(
      { ...event, replacesSeries: "gwenda-radio" },
      dates,
      "2026-09-23",
    ).preview,
    "stale",
  );
  assert.equal(
    publishState({ ...event, replacesSeries: "keep:gwenda-radio" }, dates, "2026-09-23")
      .preview,
    "current",
  );
});

test("a once event publishes as one night with no recurrence label", () => {
  assert.equal(seriesScheduleMode({ repeatUnit: "once" }), "once");
  assert.equal(recurrenceLabel({ repeatUnit: "once", startsOn: "2026-10-18" }), "");
  const document = sanitySeriesDocument({
    slug: "amo-mas",
    title: "Amo MAS",
    description: "A night of...",
    schedule: "once",
  });
  assert.equal(document.schedule, "once");
  assert.equal(document.replacesSeriesId, "");
  const linked = sanitySeriesDocument({
    slug: "amo-mas",
    title: "Amo MAS",
    schedule: "once",
    replacesSeriesId: "gwenda-radio",
  });
  assert.equal(linked.replacesSeriesId, "gwenda-radio");
});

test("uses concise weekly recurrence labels", () => {
  assert.equal(
    recurrenceLabel({ repeatEvery: 1, repeatUnit: "week", weekdays: ["wed"] }),
    "Every Wednesday",
  );
  assert.equal(
    recurrenceLabel({ repeatEvery: 2, repeatUnit: "week", weekdays: ["thu"] }),
    "Every 2 weeks on Thursday",
  );
});

test("description Markdown: bold, italic, links, line breaks and bullets reach Portable Text (#33)", () => {
  const blocks = plainToEventDescription(
    "Doors **8pm**, *late*.  \nUpstairs at [Gwenda](https://gwenda.co.uk) or [mail](mailto:hi@gwenda.co.uk).\n\n- Vinyl DJs\n- [Line-up](/whats-on/x)",
  );
  assert.equal(blocks.length, 3);
  const [first, dj, lineUp] = blocks;
  assert.deepEqual(
    first.children.map((c) => [c.text, c.marks]),
    [
      ["Doors ", []],
      ["8pm", ["strong"]],
      [", ", []],
      ["late", ["em"]],
      [".\nUpstairs at ", []],
      ["Gwenda", ["l0-0"]],
      [" or ", []],
      ["mail", ["l0-1"]],
      [".", []],
    ],
  );
  assert.deepEqual(first.markDefs, [
    { _type: "link", _key: "l0-0", href: "https://gwenda.co.uk" },
    { _type: "link", _key: "l0-1", href: "mailto:hi@gwenda.co.uk" },
  ]);
  assert.equal(dj.listItem, "bullet");
  assert.equal(lineUp.markDefs[0].href, "/whats-on/x");
});

test("description Markdown: unsafe links keep their text, escapes stay literal, headings and numbers fit the set", () => {
  const blocks = plainToEventDescription("[click](javascript:alert) 2\\*3 \\[x\\]\n\n## What to expect\n\n1. One");
  assert.deepEqual(blocks[0].markDefs, []);
  assert.equal(blocks[0].children.map((c) => c.text).join(""), "click 2*3 [x]");
  assert.equal(blocks[1].style, "normal");
  assert.equal(blocks[1].children[0].text, "What to expect");
  assert.equal(blocks[2].listItem, "bullet");
});

test("a night's own link wins over the series link", () => {
  const event = { name: "Jazz", pageUrl: "https://series.example/", dates: [
    { date: "2026-10-01", overrides: { pageUrl: "https://guest.example/" } },
    { date: "2026-10-08", overrides: {} },
  ] };
  assert.equal(resolveOccurrenceContent(event, event.dates[0]).pageUrl, "https://guest.example/");
  assert.equal(resolveOccurrenceContent(event, event.dates[1]).pageUrl, "https://series.example/");
});

test("a series with no start date and no nights ahead waits for dates", () => {
  const today = "2026-09-26";
  assert.equal(seriesAwaitingDates({ repeatUnit: "none", startsOn: "", dates: [] }, today), true);
  assert.equal(seriesAwaitingDates({ repeatUnit: "", dates: [] }, today), true);
  // Schedule cleared on a series that already ran: past nights do not count.
  assert.equal(
    seriesAwaitingDates(
      { repeatUnit: "none", startsOn: "", dates: [{ date: "2026-08-01" }], extraDates: ["2026-08-01"] },
      today,
    ),
    true,
  );
  assert.equal(seriesAwaitingDates({ repeatUnit: "none", startsOn: "2026-10-03" }, today), false);
  assert.equal(seriesAwaitingDates({ repeatUnit: "none", extraDates: ["2026-10-03"] }, today), false);
  // Every Wednesday, start date to come.
  assert.equal(
    seriesAwaitingDates({ repeatUnit: "week", weekdays: ["wed"], startsOn: "", dates: [] }, today),
    true,
  );
  assert.equal(
    seriesAwaitingDates({ repeatUnit: "week", weekdays: ["wed"], startsOn: "2026-09-30", endsOn: "2026-12-30" }, today),
    false,
  );
  assert.equal(seriesAwaitingDates({ repeatUnit: "once", startsOn: "", dates: [] }, today), false);

  const waiting = sanitySeriesDocument({ slug: "vinyl-club", title: "Vinyl Club", datesPending: true });
  assert.equal(waiting.datesPending, true);
  // Left off otherwise, so series already on the website stay unchanged.
  const dated = sanitySeriesDocument({ slug: "vinyl-club", title: "Vinyl Club" });
  assert.equal("datesPending" in dated, false);
});

test("a promotion or pop-up kitchen says so on its series and night documents and in its change hash; a night says nothing", () => {
  const base = { slug: "happy-hour", title: "Happy Hour", description: "Deals.", schedule: "repeating", nightSchedule: [] };
  assert.equal("category" in sanitySeriesDocument(base), false);
  assert.equal("category" in sanitySeriesDocument({ ...base, category: "event" }), false);
  assert.equal(sanitySeriesDocument({ ...base, category: "promotion" }).category, "promotion");
  assert.equal(sanitySeriesDocument({ ...base, category: "popup" }).category, "popup");
  const night = { slug: "happy-hour-2026-11-11", title: "Happy Hour", date: "2026-11-11", seriesId: "happy-hour" };
  assert.equal("category" in sanityEventDocument(night), false);
  assert.equal(sanityEventDocument({ ...night, category: "promotion" }).category, "promotion");
  const event = { name: "Happy Hour", slug: "happy-hour", repeatUnit: "week", dates: [{ date: "2026-11-11", overrides: {} }] };
  const plain = JSON.stringify(occurrencePayload(event, "2026-11-11"));
  assert.equal(JSON.stringify(occurrencePayload({ ...event, category: "event" }, "2026-11-11")), plain);
  assert.ok(!plain.includes("seriesCategory"));
  assert.equal(occurrencePayload({ ...event, category: "promotion" }, "2026-11-11").seriesCategory, "promotion");
});

test("a pop-up kitchen's colour goes on its series document and in its change hash; nobody else's does (#319)", () => {
  const base = { slug: "chez-pickle", title: "Chez Pickle", description: "Burgers.", schedule: "repeating", nightSchedule: [] };
  assert.equal(sanitySeriesDocument({ ...base, category: "popup", accentColor: "#0F4D32" }).accentColor, "#0f4d32");
  assert.equal("accentColor" in sanitySeriesDocument({ ...base, category: "popup" }), false, "none when it has none");
  assert.equal("accentColor" in sanitySeriesDocument({ ...base, category: "promotion", accentColor: "#0f4d32" }), false);
  assert.equal(publishedAccentColor({ category: "popup", accentColor: "#0f4d32" }), "#0f4d32");
  assert.equal(publishedAccentColor({ category: "event", accentColor: "#0f4d32" }), "");
  const event = { slug: "chez-pickle", name: "Chez Pickle", category: "popup", nightSchedule: [] };
  const plain = JSON.stringify(occurrencePayload(event, "2026-11-11"));
  assert.ok(!plain.includes("seriesAccentColor"), "a kitchen with no colour keeps its hash");
  assert.equal(occurrencePayload({ ...event, accentColor: "#0f4d32" }, "2026-11-11").seriesAccentColor, "#0f4d32");
});

test("a pop-up kitchen's colour is checked on the way in (#319)", () => {
  assert.equal(checkedAccentColor(" #0F4D32 "), "#0f4d32");
  assert.equal(checkedAccentColor("abc"), "#aabbcc");
  assert.equal(checkedAccentColor(""), "");
  assert.throws(() => checkedAccentColor("green"), { status: 400, message: /hex value/ });
});

test("a pop-up kitchen's logo goes on its series document and in its change hash; nobody else's does (#296)", () => {
  const LOGO = "image-0a1b2c3d4e5f60718293a4b5c6d7e8f901234567-900x900-png";
  const base = { slug: "chez-pickle", title: "Chez Pickle", description: "Burgers.", schedule: "repeating", nightSchedule: [] };
  assert.equal("logo" in sanitySeriesDocument({ ...base, category: "popup" }), false, "none when it has none");
  assert.deepEqual(sanitySeriesDocument({ ...base, category: "popup", logo: LOGO }).logo, {
    _type: "image",
    alt: "Chez Pickle",
    asset: { _type: "reference", _ref: LOGO },
  });
  // Only a pop-up kitchen has one on the website: a night or a deal keeps its document as it was
  assert.equal("logo" in sanitySeriesDocument({ ...base, logo: LOGO }), false);
  assert.equal("logo" in sanitySeriesDocument({ ...base, category: "promotion", logo: LOGO }), false);
  assert.equal(publishedLogo({ category: "popup", logo: { asset: LOGO } }), LOGO);
  assert.equal(publishedLogo({ category: "popup", logo: null }), "");
  assert.equal(publishedLogo({ category: "event", logo: { asset: LOGO } }), "");

  const event = { name: "Chez Pickle", slug: "chez-pickle", category: "popup", repeatUnit: "week", dates: [{ date: "2026-11-12", overrides: {} }] };
  const without = JSON.stringify(occurrencePayload(event, "2026-11-12"));
  assert.ok(!without.includes("seriesLogo"), "series without a logo keep their hash");
  assert.equal(occurrencePayload({ ...event, logo: { asset: LOGO } }, "2026-11-12").seriesLogo, `asset:${LOGO}`);
  const night = { ...event, category: "event" };
  assert.equal(
    JSON.stringify(occurrencePayload({ ...night, logo: { asset: LOGO } }, "2026-11-12")),
    JSON.stringify(occurrencePayload(night, "2026-11-12")),
    "a night's logo isn't on the website, so it doesn't change its hash",
  );
});

test("a series taking applications says so on its Sanity document and in its change hash (#41)", () => {
  const base = { slug: "jazz", title: "The Jazz Room", description: "Jazz.", schedule: "repeating", nightSchedule: [] };
  assert.equal(sanitySeriesDocument(base).takingApplications, undefined);
  assert.equal(sanitySeriesDocument({ ...base, takingApplications: true }).takingApplications, true);
  const event = { name: "The Jazz Room", slug: "jazz", repeatUnit: "week", dates: [{ date: "2026-10-07", overrides: {} }] };
  const off = JSON.stringify(occurrencePayload(event, "2026-10-07"));
  const on = JSON.stringify(occurrencePayload({ ...event, takingApplications: true }, "2026-10-07"));
  assert.notEqual(off, on);
  assert.ok(!off.includes("TakingApplications"));
});

test("an OpenTable campaign tag goes on series docs for events and pop-ups, never promotions", () => {
  const base = { slug: "chez-pickle", title: "Chez Pickle", description: "Burgers.", schedule: "repeating", nightSchedule: [] };
  assert.equal(sanitySeriesDocument({ ...base, category: "popup", bookingCampaign: "chez-pickle" }).bookingCampaign, "chezpickle");
  assert.equal(sanitySeriesDocument({ ...base, bookingCampaign: "Chez Pickle 2" }).bookingCampaign, "chezpickle2");
  assert.equal("bookingCampaign" in sanitySeriesDocument({ ...base, category: "popup" }), false);
  assert.equal("bookingCampaign" in sanitySeriesDocument({ ...base, category: "promotion", bookingCampaign: "happyhour" }), false);
  assert.equal(publishedBookingCampaign({ category: "popup", bookingCampaign: "chezpickle" }), "chezpickle");
  assert.equal(publishedBookingCampaign({ category: "promotion", bookingCampaign: "happyhour" }), "");
  const event = { slug: "chez-pickle", name: "Chez Pickle", category: "popup", nightSchedule: [] };
  const plain = JSON.stringify(occurrencePayload(event, "2026-11-11"));
  assert.ok(!plain.includes("seriesBookingCampaign"));
  assert.equal(occurrencePayload({ ...event, bookingCampaign: "chezpickle" }, "2026-11-11").seriesBookingCampaign, "chezpickle");
  assert.equal(checkedBookingCampaign("  Chez-Pickle! "), "chezpickle");
  assert.equal(checkedBookingCampaign(""), "");
  assert.throws(() => checkedBookingCampaign("---"), { status: 400, message: /letters or numbers/ });
});
