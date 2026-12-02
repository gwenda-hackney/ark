import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SERIES_SHELL,
  renderEventPage,
  socialDescription,
} from "./event-pages.js";

const env = { SITE_ENV: "production" };
const ORIGIN = "https://gwenda.co.uk";

const SHELLS = {
  [`${SERIES_SHELL}/`]: `<html><head><title>__EVENT_TITLE__ · Gwenda</title>
<meta name="description" content="__EVENT_DESCRIPTION__">
<link rel="canonical" href="${ORIGIN}${SERIES_SHELL}/">
<script type="application/ld+json">{"name":"__EVENT_TITLE__ · Gwenda"}</script></head>
<body><main class="ch-event ch-event--__EVENT_KIND__"><a href="/whats-on">Back</a>
<p class="ch-event-kicker">__EVENT_EYEBROW__</p><h1>__EVENT_TITLE__</h1>
<series-part name="book">Book a table</series-part>
<series-part name="menu:chez-pickle">/kitchen#chez-pickle</series-part>
<series-part name="form:party">Book your party</series-part>
<series-body><section class="ch-event-pending">Check back soon</section></series-body></main></body></html>`,
};
const loadShell = async (path) => SHELLS[path];

/** Published Sanity, as the queries in event-pages.js and sanity-events.js see it. */
let sanity;
const series = (id, extra = {}) => ({
  id,
  title: "Negroni & Chess",
  schedule: "repeating",
  recurrence: "every week on Tuesday",
  description: "Chess, negronis & <friends>.\n\nSecond paragraph.",
  formerSlugs: [],
  ...extra,
});
const night = (seriesId, date, extra = {}) => ({
  id: `${seriesId}-${date}`,
  slug: `${seriesId}-${date}`,
  title: "Negroni & Chess",
  seriesId,
  date,
  recurrence: "every week on Tuesday",
  description: "Bring a board.",
  hasImage: true,
  ...extra,
});

beforeEach(() => {
  sanity = {
    series: [series("negroni-chess", { formerSlugs: ["negroni-night"] })],
    events: [night("negroni-chess", "2099-01-06")],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input) => {
      const query = new URL(String(input)).searchParams.get("query") || "";
      let result;
      if (query.includes('_type == "eventSeries"')) result = sanity.series;
      else result = sanity.events;
      return new Response(JSON.stringify({ result }));
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const render = (path) => renderEventPage(env, path, loadShell);

describe("series page", () => {
  it("shows what was published, at the series' own address", async () => {
    const response = await render("/whats-on/negroni-chess");
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=60");
    const html = await response.text();
    expect(html).toContain("<title>Negroni &amp; Chess · Gwenda</title>");
    expect(html).toContain(`href="${ORIGIN}/whats-on/negroni-chess/"`);
    expect(html).toContain('{"name":"Negroni & Chess · Gwenda"}');
    expect(html).toContain("Every Tuesday");
    expect(html).toContain('class="ch-event ch-event--event"');
    // The next night: its date on the sticker, the words, the way to book.
    expect(html).toContain("<span>Tue</span><b>6</b><span>Jan</span>");
    expect(html).toContain("Chess, negronis &amp; &lt;friends&gt;.");
    expect(html).toContain(">Book a table for Tue 6 Jan</a>");
    // OpenTable opened on that night (7pm: the night has no time of its own)
    expect(html).toContain("dateTime=2099-01-06T19:00");
    expect(html).not.toContain("series-part");
    expect(html).not.toContain("__EVENT_");
    expect(html).not.toContain("series-body>");
    expect(html).not.toContain("Check back soon");
  });

  it("shows the record in a night's empty frame, not the faded logo (#240)", async () => {
    const html = await (await render("/whats-on/negroni-chess")).text();
    expect(html).toMatch(
      /<span class="[^"]*ch-event-photo--mark"\s*><svg\b[^>]*\sclass="ch-record ch-night-mark"/,
    );
    expect(html).not.toMatch(/<img\b[^>]*ch-night-mark/);
  });

  it("shows the series' gallery when it has one", async () => {
    sanity.series = [
      series("negroni-chess", {
        gallery: [
          {
            url: "https://cdn.sanity.io/images/p/d/a-800x600.jpg",
            width: 800,
            height: 600,
            alt: "",
          },
        ],
      }),
    ];
    const html = await (await render("/whats-on/negroni-chess")).text();
    expect(html).toContain("series-gallery-item");
    expect(html).toContain('alt="Negroni &amp; Chess, photo 1"');
  });

  it("shows a promotion as a deal: its days and hours, not a night", async () => {
    sanity.series = [
      series("cocktail-hour", {
        title: "Cocktail Hour",
        category: "promotion",
        recurrence: "Every Wednesday and Thursday and Friday and Saturday",
      }),
    ];
    sanity.events = [
      night("cocktail-hour", "2099-01-07", {
        title: "Cocktail Hour",
        startTime: "17:00",
        endTime: "18:30",
        offer: "20% off",
      }),
    ];
    const html = await (await render("/whats-on/cocktail-hour")).text();
    expect(html).toContain("ch-event--promotion");
    expect(html).toContain('<span class="ch-stand-tag">Deal</span>');
    expect(html).toContain("Wed to Sat, 5–6:30pm");
    expect(html).toContain("20% off");
    expect(html).not.toContain("ch-night-date");
    expect(html).not.toMatch(/Next up|More dates/);
  });

  it("shows a pop-up kitchen with its logo and Instagram from ops, and the way to its menu", async () => {
    const logo =
      "https://cdn.sanity.io/images/p/production/logo123-900x900.png";
    sanity.series = [
      series("chez-pickle", {
        title: "Chez Pickle",
        category: "popup",
        schedule: "once",
        recurrence: "",
        pageUrl: "https://www.instagram.com/chezpickle",
        logo: { url: logo, width: 900, height: 900 },
      }),
    ];
    sanity.events = [
      night("chez-pickle", "2099-01-08", {
        title: "Chez Pickle",
        recurrence: "",
        startTime: "17:00",
        endTime: "22:00",
      }),
    ];
    const html = await (await render("/whats-on/chez-pickle")).text();
    expect(html).toContain("ch-event--popup");
    expect(html).toContain('<span class="ch-stand-tag">Pop-up kitchen</span>');
    expect(html).toContain("ch-stand-photo--logo");
    expect(html).toContain(`src="${logo}?w=416&amp;q=86&amp;auto=format"`);
    expect(html).toContain('href="https://www.instagram.com/chezpickle"');
    expect(html).toContain('<a class="ch-btn" href="/kitchen#chez-pickle">');
    expect(html).toContain("Thu 8 Jan, 5–10pm");
  });

  it("shows a pop-up kitchen with no logo in ops by its name and picture alone", async () => {
    sanity.series = [
      series("chez-pickle", {
        title: "Chez Pickle",
        category: "popup",
        schedule: "once",
        recurrence: "",
      }),
    ];
    sanity.events = [
      night("chez-pickle", "2099-01-08", {
        title: "Chez Pickle",
        recurrence: "",
      }),
    ];
    const html = await (await render("/whats-on/chez-pickle")).text();
    expect(html).toContain("ch-event--popup");
    expect(html).not.toContain("ch-stand-photo--logo");
    expect(html).not.toContain("chez-pickle.webp");
  });

  it("opens a pop-up kitchen on the chosen night when ?date= is given and lists the others", async () => {
    sanity.series = [
      series("chez-pickle", {
        title: "Chez Pickle",
        category: "popup",
        schedule: "repeating",
        recurrence: "Every Thursday and Friday",
      }),
    ];
    sanity.events = [
      night("chez-pickle", "2099-01-08", {
        title: "Chez Pickle",
        startTime: "17:00",
        endTime: "22:00",
      }),
      night("chez-pickle", "2099-01-09", {
        title: "Chez Pickle",
        startTime: "18:00",
        endTime: "22:00",
      }),
    ];
    const html = await (
      await render("/whats-on/chez-pickle/?date=2099-01-09")
    ).text();
    expect(html).toContain(`href="${ORIGIN}/whats-on/chez-pickle/"`);
    expect(html).toContain("Fri 9 Jan, 6–10pm");
    expect(html).toContain(">Book a table for Fri 9 Jan</a>");
    expect(html).toContain("dateTime=2099-01-09T18:00");
    expect(html).toContain("More dates");
    expect(html).toContain('href="/whats-on/chez-pickle/?date=2099-01-08"');
  });

  it("sends people to a form when the event's link in ops is one of ours", async () => {
    // Hiring the place: no dates, and its Link is the party enquiry form.
    sanity.series = [
      series("hire-gwenda", {
        title: "Hire Gwenda",
        schedule: "manual",
        recurrence: "",
        datesPending: true,
        pageUrl: "https://gwenda.co.uk/contact/party",
      }),
    ];
    sanity.events = [];
    const html = await (await render("/whats-on/hire-gwenda")).text();
    expect(html).toContain(
      '<a class="ch-btn ch-btn--solid" href="/contact/party">Book your party</a>',
    );
    // In place of Book a table, and not as a link off the site
    expect(html).not.toContain("Book a table");
    expect(html).not.toContain('href="https://gwenda.co.uk/contact/party"');
  });

  it("has no form button for an event with no such link, nor Book a table before it has a date", async () => {
    sanity.series = [
      series("hire-gwenda", {
        title: "Hire Gwenda",
        schedule: "manual",
        recurrence: "",
        datesPending: true,
      }),
    ];
    sanity.events = [];
    const html = await (await render("/whats-on/hire-gwenda")).text();
    // No night to book for: the menu bar's Book a table is the way in.
    expect(html).not.toContain("Book a table");
    expect(html).not.toContain("Book your party");
  });

  it("sends a former web address to the new one straight away", async () => {
    const response = await render("/whats-on/negroni-night/");
    expect(response.status).toBe(301);
    expect(response.headers.get("Location")).toBe("/whats-on/negroni-chess/");
  });

  it("sends a series that has ended to What's on", async () => {
    sanity.series.push(series("summer-nights", { title: "Summer nights" }));
    sanity.events.push(night("summer-nights", "2000-07-04"));
    const response = await render("/whats-on/summer-nights");
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/whats-on/");
  });

  it("leaves an address that was never a series to the site's 404 page", async () => {
    // Not an event page: the static site answers, and it has no such page
    expect(await render("/whats-on/no-such-series")).toBeNull();
    expect(await render("/whats-on/no-such-series/")).toBeNull();
  });

  it("sends the old schedule to What's on for good (#240)", async () => {
    for (const path of ["/whats-on/schedule", "/whats-on/schedule/"]) {
      const response = await render(path);
      expect(response.status).toBe(301);
      expect(response.headers.get("Location")).toBe("/whats-on/");
    }
  });

  it("sends a built shell to What's on: it's no page of its own", async () => {
    const response = await render(`${SERIES_SHELL}/`);
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/whats-on/");
  });

  it("leaves other paths alone", async () => {
    expect(await render("/menu")).toBeNull();
    expect(await render("/whats-on/a/b/c")).toBeNull();
  });
});

describe("night pages", () => {
  it("are gone: a night's address is the site's 404 page", async () => {
    for (const path of [
      "/whats-on/negroni-chess/2026-09-29/",
      "/whats-on/negroni-chess/2026-09-29/ticket/",
    ]) {
      expect(await renderEventPage(env, path, loadShell)).toBeNull();
    }
  });
});

describe("socialDescription", () => {
  it("returns short text unchanged", () => {
    expect(socialDescription("Launch party at Gwenda.")).toBe(
      "Launch party at Gwenda.",
    );
  });

  it("truncates long copy on a word boundary", () => {
    const long =
      "We're hosting a private launch party to celebrate the opening of Gwenda, and we'd love for you to come join us. Free signature cocktail from 5 to 7pm, music, and friends.";
    const result = socialDescription(long);
    expect(result.length).toBeLessThanOrEqual(160);
    expect(result.endsWith("…")).toBe(true);
  });
});
