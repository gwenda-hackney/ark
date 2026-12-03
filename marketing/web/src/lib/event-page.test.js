import { describe, expect, it } from "vitest";
import {
  MORE_DATES,
  eventPageModel,
  renderEventPage,
  siteFormLink,
  GALLERY_HEADINGS,
} from "./event-page.js";
import { recordSvg } from "./chart-record.js";
import { oversizedPictures } from "../../scripts/ci/smoke-test-lib.mjs";
import { bookingUrl, bookingUrlFor } from "../config/booking";

const TODAY = "2099-01-06";
/** What the built shell hands over when bookings are on: the button's words. */
const BOOKINGS_ON = ["book", "Book a table"];
const FLYER =
  "https://cdn.sanity.io/images/p/d/abc-1080x1528.jpg?w=1600&auto=format&q=86#whole";

const night = (date, extra = {}) => ({
  date,
  title: "Karaoke",
  startTime: "19:00",
  endTime: "22:00",
  ...extra,
});

/** A repeating night, as buildSeriesDetail gives it. */
const karaoke = (extra = {}) => ({
  seriesId: "karaoke",
  title: "Karaoke",
  schedule: "repeating",
  recurrence: "every week on Thursday",
  heroImageUrl: FLYER,
  fullDescription: "The mic is open.\n\n**No talent** needed.",
  nights: [night("2099-01-08", { offer: "£6 beer" }), night("2099-01-15")],
  upcomingDates: [{ date: "2099-01-08" }, { date: "2099-01-15" }],
  ...extra,
});

const page = (detail, options = {}) => {
  const model = eventPageModel(detail, { today: TODAY, ...options });
  return { model, html: renderEventPage(model) };
};

describe("an ordinary night", () => {
  it("shows the next date, its time, the offer and the words", () => {
    const { model, html } = page(karaoke());
    expect(model.kicker).toBe("Every Thursday");
    expect(html).toContain("<span>Thu</span><b>8</b><span>Jan</span>");
    expect(html).toContain('<p class="ch-night-label">Next up</p>');
    expect(html).toContain('<p class="ch-night-time">Thu 8 Jan, 7–10pm</p>');
    expect(html).toContain('<p class="ch-night-offer">£6 beer</p>');
    expect(html).toContain("<strong>No talent</strong> needed.");
  });

  it("shows a flyer whole, at its own shape", () => {
    const { html } = page(karaoke());
    expect(html).toContain("ch-night-photo--whole");
    expect(html).toContain("--shape: 0.7068");
  });

  it("offers the flyer in sizes, so a phone doesn't download a poster (#240)", () => {
    // The flyer's address comes with w=1600 on it already (FLYER).
    const { html } = page(karaoke());
    const [img] = /<img\b[^>]*>/.exec(html);
    const offered = /\ssrcset="([^"]*)"/
      .exec(img)?.[1]
      .replace(/&amp;/g, "&")
      .split(/,\s+/)
      .map((candidate) => {
        const [url, width] = candidate.split(" ");
        return {
          asks: Number(new URL(url).searchParams.get("w")),
          says: Number.parseInt(width, 10),
        };
      });
    expect(offered?.length).toBeGreaterThan(2);
    // Each address asks the image CDN for the width it says it is...
    for (const { asks, says } of offered) expect(asks).toBe(says);
    // ...from a thumbnail up to the file's own 1080px, and no further.
    expect(offered[0].says).toBeLessThanOrEqual(320);
    expect(offered.at(-1).says).toBe(1080);
    expect(img).toMatch(/\ssizes="[^"]+"/);
    // The rule the deploy check holds every page to.
    expect(oversizedPictures(html)).toEqual([]);
  });

  it("has the record in the empty frame where there is no flyer, not the logo (#240)", () => {
    const { html } = page(karaoke({ heroImageUrl: "" }));
    const frame = html.split(/<span class="[^"]*ch-event-photo--mark"\s*>/)[1];
    expect(
      frame?.startsWith(
        recordSvg({ size: "large", className: "ch-night-mark" }),
      ),
    ).toBe(true);
    expect(html).not.toMatch(/<img\b[^>]*ch-night-mark/);
    expect(html).toContain("<span>Thu</span><b>8</b>");
  });

  it("says Tonight on the day, on red", () => {
    const { html } = page(karaoke(), { today: "2099-01-08" });
    expect(html).toContain('<p class="ch-night-label">Tonight</p>');
    expect(html).toContain("ch-night--tonight");
  });

  it("books a table for that night: OpenTable opened on its date and start time", () => {
    const { model, html } = page(karaoke(), { parts: new Map([BOOKINGS_ON]) });
    expect(model.lead.book).toEqual({
      href: bookingUrlFor({
        date: "2099-01-08",
        time: "19:00",
        campaign: "karaoke",
      }),
      label: "Book a table for Thu 8 Jan",
    });
    expect(model.lead.book.href).not.toBe(bookingUrl);
    expect(html).toContain(">Book a table for Thu 8 Jan</a>");
    expect(html).toContain("dateTime=2099-01-08T19:00&amp;ot_campaign=karaoke");
    expect(html).toMatch(
      /<a class="ch-btn ch-btn--solid" href="[^"]+" target="_blank" rel="noopener noreferrer">Book a table for Thu 8 Jan<\/a>/,
    );
  });

  it("says tonight or tomorrow on the button, as the page does", () => {
    const parts = new Map([BOOKINGS_ON]);
    expect(
      page(karaoke(), { today: "2099-01-08", parts }).model.lead.book.label,
    ).toBe("Book a table for tonight");
    expect(
      page(karaoke(), { today: "2099-01-07", parts }).model.lead.book.label,
    ).toBe("Book a table for tomorrow");
  });

  it("books the special night it leads with, at that night's time", () => {
    const special = night("2099-01-08", {
      startTime: "20:15",
      artist: "Ross",
      isSpecialEdition: true,
    });
    const { model } = page(
      karaoke({ featuredGuest: special, nights: [special] }),
      { parts: new Map([BOOKINGS_ON]) },
    );
    expect(model.lead.book.href).toBe(
      bookingUrlFor({
        date: "2099-01-08",
        time: "20:15",
        campaign: "karaoke",
      }),
    );
  });

  it("has no Book a table when bookings are off", () => {
    const { model, html } = page(karaoke());
    expect(model.lead.book).toBeNull();
    expect(html).not.toContain("Book a table");
  });

  it("has no Book a table for a night that's been and gone", () => {
    const { model } = page(karaoke({ nights: [night("2099-01-05")] }), {
      parts: new Map([BOOKINGS_ON]),
    });
    expect(model.lead.book).toBeNull();
  });

  it("lists the dates after the next one, from every night it has", () => {
    const nights = Array.from({ length: 12 }, (_, week) =>
      night(`2099-01-${String(8 + week * 7).padStart(2, "0")}`),
    ).filter((row) => row.date <= "2099-01-29");
    const later = [night("2099-02-05"), night("2099-02-12")];
    const { model, html } = page(karaoke(), { nights: [...nights, ...later] });
    expect(model.moreDates.map((row) => row.date)).toEqual([
      "2099-01-15",
      "2099-01-22",
      "2099-01-29",
      "2099-02-05",
      "2099-02-12",
    ]);
    expect(model.moreDates.length).toBeLessThanOrEqual(MORE_DATES);
    expect(html).toContain("More dates");
    expect(html).toContain('<time datetime="2099-01-22">Thu 22 Jan</time>');
    // The usual time isn't said again on every line.
    expect(html).not.toContain("ch-event-date-time");
  });

  it("links the one-off that takes a night's place", () => {
    const { html } = page(
      karaoke({
        upcomingDates: [
          { date: "2099-01-08" },
          {
            date: "2099-01-15",
            displaced: true,
            href: "/whats-on/big-one",
            line: "Thur 15 Jan: Big One instead",
          },
        ],
      }),
    );
    expect(html).toContain(
      '<a href="/whats-on/big-one">Thur 15 Jan: Big One instead</a>',
    );
  });

  it("escapes what ops typed", () => {
    const { html } = page(
      karaoke({
        nights: [night("2099-01-08", { offer: "<b>x</b>", artist: '"Ross"' })],
      }),
    );
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).toContain("With &quot;Ross&quot;");
  });
});

describe("an event over several days", () => {
  const jam = {
    seriesId: "jam",
    title: "EPIC Jam",
    schedule: "manual",
    heroImageUrl: FLYER,
    fullDescription: "Saturday: DJs.\n\nSunday: films.",
    nights: [
      night("2099-01-10", {
        title: "EPIC Jam",
        startTime: "12:00",
        endTime: "20:00",
        description: "DJs and a live band.",
        heroImageUrl: FLYER,
      }),
      night("2099-01-11", {
        title: "EPIC Jam",
        startTime: "13:00",
        endTime: "18:00",
        description: "A film and a Q&A.",
        heroImageUrl: FLYER,
      }),
    ],
  };

  it("shows each day with its own time and words", () => {
    const { model, html } = page(jam, { nights: jam.nights });
    expect(model.kicker).toBe("2 dates");
    expect(html).toContain("Sat 10 Jan to Sun 11 Jan");
    expect(html).toContain("Day by day");
    expect(model.days.map((day) => [day.date, day.when])).toEqual([
      ["2099-01-10", "noon–8pm"],
      ["2099-01-11", "1–6pm"],
    ]);
    expect(html).toContain("DJs and a live band.");
    expect(html).toContain("A film and a Q&amp;A.");
    // The same flyer isn't shown again beside each day.
    expect(html).not.toContain("ch-event-day-flyer");
    expect(html).not.toContain("More dates");
  });

  /** The flyer's own sticker: the one in the lead, ahead of the days'. */
  const flyerSticker = (html) =>
    html.slice(0, html.indexOf("Day by day")).replace(/\s+/g, " ");

  it("has the whole run on the flyer's sticker, as its card has", () => {
    const { model, html } = page(jam, { nights: jam.nights });
    expect(model.lead.date).toEqual({
      weekday: "Sat–Sun",
      day: "10–11",
      month: "Jan",
    });
    expect(flyerSticker(html)).toContain(
      "<span>Sat–Sun</span><b>10–11</b><span>Jan</span>",
    );
  });

  it("keeps one sticker for each day in the list", () => {
    const { html } = page(jam, { nights: jam.nights });
    const list = html.slice(html.indexOf("Day by day"));
    expect(list).toContain("<span>Sat</span><b>10</b><span>Jan</span>");
    expect(list).toContain("<span>Sun</span><b>11</b><span>Jan</span>");
    expect(list).not.toContain("Sat–Sun");
  });

  it("books each day for itself, at its own time, and not the run as a whole", () => {
    const { model, html } = page(jam, {
      nights: jam.nights,
      parts: new Map([BOOKINGS_ON]),
    });
    expect(model.lead.book).toBeNull();
    expect(model.days.map((day) => day.book)).toEqual([
      {
        href: bookingUrlFor({
          date: "2099-01-10",
          time: "12:00",
          campaign: "jam",
        }),
        label: "Book a table for Sat 10 Jan",
      },
      {
        href: bookingUrlFor({
          date: "2099-01-11",
          time: "13:00",
          campaign: "jam",
        }),
        label: "Book a table for Sun 11 Jan",
      },
    ]);
    const list = html.slice(html.indexOf("Day by day"));
    expect(list).toContain(">Book a table for Sat 10 Jan</a>");
    expect(list).toContain(">Book a table for Sun 11 Jan</a>");
    expect(flyerSticker(html)).not.toContain("Book a table");
  });

  it("has only the next day on the sticker when the days aren't in a row", () => {
    const apart = {
      ...jam,
      nights: [jam.nights[0], { ...jam.nights[1], date: "2099-01-17" }],
    };
    const { html } = page(apart, { nights: apart.nights });
    expect(flyerSticker(html)).toContain(
      "<span>Sat</span><b>10</b><span>Jan</span>",
    );
    expect(flyerSticker(html)).not.toContain("10–");
  });
});

describe("a promotion", () => {
  const deal = karaoke({
    title: "Cocktail Hour",
    recurrence: "Every Wednesday and Thursday and Friday and Saturday",
    nights: [
      night("2099-01-07", {
        startTime: "17:00",
        endTime: "18:30",
        offer: "20% off",
      }),
    ],
  });

  it("shows the days and hours and the offer, with no dates or nights", () => {
    const { model, html } = page(deal, { category: "promotion" });
    expect(model.kicker).toBe("");
    expect(html).toContain('<span class="ch-stand-tag">Deal</span>');
    expect(html).toContain("ch-stand--deal");
    expect(html).toContain('<p class="ch-night-time">Wed to Sat, 5–6:30pm</p>');
    expect(html).toContain("20% off");
    expect(html).not.toContain("ch-night-date");
    expect(html).not.toMatch(/night\b(?!-)/i);
  });

  it("has no Book a table of its own: it names no night (the menu bar's covers it)", () => {
    const { model, html } = page(deal, {
      category: "promotion",
      parts: new Map([BOOKINGS_ON]),
    });
    expect(model.lead.book).toBeNull();
    expect(html).not.toContain("Book a table");
  });
});

describe("a pop-up kitchen", () => {
  const LOGO = "https://cdn.sanity.io/images/p/d/logo123-900x900.png";
  /** Its series as ops publishes it (#296): its logo and its Instagram. */
  const kitchen = {
    seriesId: "chez-pickle",
    title: "Chez Pickle",
    schedule: "once",
    heroImageUrl: FLYER,
    fullDescription: "Smashed burgers and fries.",
    pageUrl: "https://www.instagram.com/chezpickle",
    logo: { url: LOGO, width: 900, height: 900 },
    nights: [night("2099-01-08", { title: "Chez Pickle", artist: "POP UP" })],
  };
  const parts = new Map([
    ["menu:chez-pickle", "/kitchen#chez-pickle"],
    BOOKINGS_ON,
  ]);

  it("shows when they're in, their logo from ops, their menu and their Instagram", () => {
    const { html } = page(kitchen, {
      category: "popup",
      nights: kitchen.nights,
      parts,
    });
    expect(html).toContain('<span class="ch-stand-tag">Pop-up kitchen</span>');
    expect(html).toContain("ch-stand-photo--logo");
    const img = /<img\b[^>]*>/.exec(html.split("ch-stand-photo--logo")[1])?.[0];
    expect(img).toContain(`src="${LOGO}?w=416&amp;q=86&amp;auto=format"`);
    expect(img).toContain(`${LOGO}?w=832&amp;q=86&amp;auto=format 2x`);
    expect(img).toContain('alt="Chez Pickle"');
    expect(html).not.toContain(FLYER.replace(/[?#].*$/, ""));
    expect(html).toContain('<p class="ch-night-time">Thu 8 Jan, 7–10pm</p>');
    expect(html).toContain("Smashed burgers and fries.");
    expect(html).toContain(
      '<a class="ch-btn" href="/kitchen#chez-pickle">See the menu</a>',
    );
    expect(html).toContain('href="https://www.instagram.com/chezpickle"');
    expect(html).not.toContain("With POP UP");
    expect(oversizedPictures(html)).toEqual([]);
  });

  it("shows its flyer when ops has no logo for it, and nothing the site's code holds", () => {
    const { html } = page(
      { ...kitchen, logo: null, pageUrl: "" },
      {
        category: "popup",
        nights: kitchen.nights,
        // What the built shell carried before #296: never used now
        parts: new Map([
          ...parts,
          [
            "logo:chez pickle",
            '<img src="/chez-pickle.webp" alt="Chez Pickle">',
          ],
          ["page:chez pickle", "https://www.instagram.com/chezpickle"],
        ]),
      },
    );
    expect(html).not.toContain("ch-stand-photo--logo");
    expect(html).not.toContain("/chez-pickle.webp");
    expect(html).toContain(FLYER.replace(/[?#].*$/, ""));
    expect(html).not.toContain("instagram.com/chezpickle");
  });

  it("books a table for the next night they're in, with the pop-up campaign tag", () => {
    const { model } = page(kitchen, {
      category: "popup",
      nights: kitchen.nights,
      parts,
    });
    expect(model.lead.book).toEqual({
      href: bookingUrlFor({
        date: "2099-01-08",
        time: "19:00",
        campaign: "chezpickle",
      }),
      label: "Book a table for Thu 8 Jan",
    });

    const custom = page(
      { ...kitchen, bookingCampaign: "winterpickle" },
      { category: "popup", nights: kitchen.nights, parts },
    );
    expect(custom.model.lead.book.href).toBe(
      bookingUrlFor({
        date: "2099-01-08",
        time: "19:00",
        campaign: "winterpickle",
      }),
    );
  });

  it("leads to the food page when it has no chapter of its own", () => {
    const { html } = page(kitchen, {
      category: "popup",
      nights: kitchen.nights,
    });
    expect(html).toContain(
      '<a class="ch-btn" href="/kitchen">See the menu</a>',
    );
  });

  it("shows the other available nights and lets you open or book a chosen night", () => {
    const multi = {
      ...kitchen,
      schedule: "repeating",
      nights: [
        night("2099-01-08", {
          title: "Chez Pickle",
          startTime: "17:00",
          endTime: "22:00",
        }),
        night("2099-01-09", {
          title: "Chez Pickle",
          startTime: "17:00",
          endTime: "22:00",
        }),
        night("2099-01-12", {
          title: "Chez Pickle",
          startTime: "18:00",
          endTime: "22:00",
        }),
      ],
    };
    const defaultView = page(multi, {
      category: "popup",
      nights: multi.nights,
      parts,
    });
    expect(defaultView.model.moreDates.map((row) => row.date)).toEqual([
      "2099-01-09",
      "2099-01-12",
    ]);
    expect(defaultView.html).toContain("More dates");
    expect(defaultView.html).toContain(
      'href="/whats-on/chez-pickle/?date=2099-01-09"',
    );
    expect(defaultView.html).toContain(
      "dateTime=2099-01-09T17:00&amp;ot_campaign=chezpickle",
    );
    expect(defaultView.html).toContain(
      "dateTime=2099-01-12T18:00&amp;ot_campaign=chezpickle",
    );

    const chosenView = page(multi, {
      category: "popup",
      nights: multi.nights,
      parts,
      selectedDate: "2099-01-09",
    });
    expect(chosenView.model.lead.when).toBe("Fri 9 Jan, 5–10pm");
    expect(chosenView.model.lead.book).toEqual({
      href: bookingUrlFor({
        date: "2099-01-09",
        time: "17:00",
        campaign: "chezpickle",
      }),
      label: "Book a table for Fri 9 Jan",
    });
    expect(chosenView.model.moreDates.map((row) => row.date)).toEqual([
      "2099-01-08",
      "2099-01-12",
    ]);
    expect(chosenView.html).toContain(
      "dateTime=2099-01-08T17:00&amp;ot_campaign=chezpickle",
    );
  });
});

describe("a series with no dates yet", () => {
  it("keeps the shell's check-back line, and no night to book a table for", () => {
    const model = eventPageModel(
      { seriesId: "jazz", title: "Jazz", datesPending: true, nights: [] },
      { today: TODAY, parts: new Map([BOOKINGS_ON]) },
    );
    expect(model.kicker).toBe("Dates to be announced");
    expect(model.lead.book).toBeNull();
    expect(
      renderEventPage(model, { pending: "<p>Check back soon</p>" }),
    ).toContain("<p>Check back soon</p>");
  });
});

describe("an event that sends people to a form", () => {
  const parts = new Map([
    BOOKINGS_ON,
    ["form:party", "Book your party"],
    ["form:tom", "Tom &amp; Jerry&#39;s"],
  ]);

  it("knows this site's forms, however the link was typed in ops", () => {
    const party = { href: "/contact/party", label: "Book your party" };
    expect(siteFormLink("https://gwenda.co.uk/contact/party", parts)).toEqual(
      party,
    );
    expect(
      siteFormLink("https://www.gwenda.co.uk/contact/party/", parts),
    ).toEqual(party);
    expect(siteFormLink("/contact/party", parts)).toEqual(party);
    expect(siteFormLink("/contact/tom", parts)?.label).toBe("Tom & Jerry's");
  });

  it("is not fooled by other sites, other pages, or a form we don't have", () => {
    for (const link of [
      "",
      "https://example.com/contact/party",
      "https://gwenda.co.uk.evil.example/contact/party",
      "//evil.example/contact/party",
      "https://gwenda.co.uk/whats-on",
      "https://gwenda.co.uk/contact/verify",
      "https://gwenda.co.uk/contact/nope",
      "javascript:alert(1)",
    ]) {
      expect(siteFormLink(link, parts), link).toBeNull();
    }
  });

  it("puts the form's button on a night whose link is the form", () => {
    const { html } = page(
      karaoke({
        nights: [night("2099-01-08", { pageUrl: "/contact/party" })],
      }),
      { parts },
    );
    expect(html).toContain(
      '<a class="ch-btn ch-btn--solid" href="/contact/party">Book your party</a>',
    );
    expect(html).not.toContain("Book a table");
  });

  it("leaves any other link as it was: their page, beside Book a table", () => {
    const { html } = page(
      karaoke({
        nights: [night("2099-01-08", { pageUrl: "https://partiful.com/e/x" })],
      }),
      { parts },
    );
    expect(html).toContain("Book a table");
    expect(html).toContain('href="https://partiful.com/e/x"');
    expect(html).not.toContain("Book your party");
  });
});

describe("the gallery's heading", () => {
  const photos = [
    {
      url: "https://cdn.sanity.io/images/p/d/a-1600x1200.jpg",
      width: 1600,
      height: 1200,
    },
    {
      url: "https://cdn.sanity.io/images/p/d/b-1600x1200.jpg",
      width: 1600,
      height: 1200,
    },
  ];
  const heading = (category) =>
    page(karaoke({ gallery: photos }), { category }).html.match(
      /ch-photos">\s*<h2 class="ch-poster">\s*([^<]*?)\s*<\/h2>/,
    )?.[1];

  it("says What's cooking on a pop-up kitchen, What's pouring on a deal, On the night on an event", () => {
    expect(heading("popup")).toBe(GALLERY_HEADINGS.popup);
    expect(heading("promotion")).toBe(GALLERY_HEADINGS.promotion);
    expect(heading("event")).toBe(GALLERY_HEADINGS.event);
    expect(GALLERY_HEADINGS).toEqual({
      popup: "What’s cooking",
      promotion: "What’s pouring",
      event: "On the night",
    });
  });
});

describe("a pop-up kitchen with multiple dated menus", () => {
  const CHEZ_MENUS = JSON.stringify([
    {
      id: "chez-pickle",
      name: "Chez Pickle",
      href: "/kitchen#chez-pickle",
      startsOn: "2099-01-01",
      endsOn: "",
      days: ["wed", "thu", "fri", "sat", "sun"],
      datesLabel: "from 1 Jan",
      daysLabel: "Wed–Sun",
      bounded: false,
    },
    {
      id: "chez-pickle-christmas-menu",
      name: "Christmas Menu",
      href: "/kitchen#chez-pickle-christmas-menu",
      startsOn: "2099-01-14",
      endsOn: "2099-01-16",
      days: ["wed", "thu", "fri"],
      datesLabel: "14–16 Jan",
      daysLabel: "Wed–Fri",
      bounded: true,
    },
  ]);

  const chezDetail = {
    seriesId: "chez-pickle",
    title: "Chez Pickle",
    description: "Smashed burgers.",
    nights: [
      night("2099-01-08"),
      night("2099-01-14"),
      night("2099-01-15"),
      night("2099-01-17"),
    ],
  };

  it("lists every active menu with its dates and switches the button for a chosen date", () => {
    const parts = new Map([
      BOOKINGS_ON,
      ["menu:chez-pickle", "/kitchen#chez-pickle"],
      ["menus:chez-pickle", CHEZ_MENUS.replace(/"/g, "&#34;")],
    ]);

    const mainView = page(chezDetail, {
      category: "popup",
      today: "2099-01-08",
      parts,
    });
    expect(mainView.html).toContain(">See Chez Pickle</a>");
    expect(mainView.html).toContain('<h2 class="ch-poster">Menus</h2>');
    expect(mainView.html).toContain(
      '<a class="ch-event-menu-name" href="/kitchen#chez-pickle-christmas-menu">Christmas Menu</a><span class="ch-event-menu-when">14–16 Jan · Wed–Fri</span>',
    );
    expect(mainView.html).toContain(
      'href="/kitchen#chez-pickle-christmas-menu">Christmas Menu</a>',
    );

    const xmasView = page(chezDetail, {
      category: "popup",
      nights: chezDetail.nights,
      today: "2099-01-08",
      selectedDate: "2099-01-15",
      parts,
    });
    expect(xmasView.html).toContain(
      'href="/kitchen#chez-pickle-christmas-menu">See Christmas Menu</a>',
    );
  });
});
