import { describe, expect, it } from "vitest";
import { bookingCampaignFor, normalizeBookingCampaign } from "./booking-campaign.js";

describe("normalizeBookingCampaign", () => {
  it("strips punctuation, spaces and accents to lowercase letters and digits", () => {
    expect(normalizeBookingCampaign("chez-pickle")).toBe("chezpickle");
    expect(normalizeBookingCampaign("Chez Pickle")).toBe("chezpickle");
    expect(normalizeBookingCampaign("Pinsa a Roma!")).toBe("pinsaaroma");
    expect(normalizeBookingCampaign("Café Nuit 2")).toBe("cafenuit2");
    expect(normalizeBookingCampaign("Negroni's Night")).toBe("negronisnight");
  });

  it("returns empty string for empty or punctuation-only input", () => {
    expect(normalizeBookingCampaign("")).toBe("");
    expect(normalizeBookingCampaign(null)).toBe("");
    expect(normalizeBookingCampaign("---")).toBe("");
  });
});

describe("bookingCampaignFor", () => {
  it("prefers the custom bookingCampaign over slug/seriesId", () => {
    expect(
      bookingCampaignFor({
        bookingCampaign: "winterpickle",
        slug: "chez-pickle",
      }),
    ).toBe("winterpickle");
  });

  it("falls back to slug or seriesId when bookingCampaign is blank", () => {
    expect(
      bookingCampaignFor({ bookingCampaign: "", slug: "chez-pickle" }),
    ).toBe("chezpickle");
    expect(bookingCampaignFor({ seriesId: "pinsa-a-roma" })).toBe("pinsaaroma");
  });
});
