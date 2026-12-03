/**
 * Preload Chez Pickle's Christmas Menu (17–19 Dec) in Draft status (`enabled: false`):
 * hidden from gwenda.co.uk until turned on in ops.
 *
 * Uses the menu use-cases (`createMenu`, `createMenuSection`, `createMenuItem`) so
 * chapters, groups, digital placements, and item fields match what the editor creates.
 * Safe to run again; --dry-run changes nothing.
 */
import { listEvents } from "../ops/site/src/events/server/event-store.js";
import { createMenuItem, createMenuSection } from "../ops/site/src/menu/server/menu-store.js";
import { createMenu, listMenus } from "../ops/site/src/menu/server/menus.js";
import { opsDataForMigration } from "../scripts/lib/ops-migration.mjs";

export const app = "ops";
export const phase = "post";
export const about = "Menus: preload Chez Pickle Christmas Menu as Draft (17–19 Dec)";

export const CHRISTMAS_MENU = {
  name: "Christmas Menu",
  kind: "kitchen",
  startsOn: "2026-12-17",
  endsOn: "2026-12-19",
  days: ["thu", "fri", "sat"],
  enabled: false,
  chapter: {
    title: "Christmas Menu",
    slug: "chez-pickle-christmas",
    subtitle:
      "Order at the bar. Tell us about any allergies. We take every care, but can't guarantee against cross-contamination.",
  },
  groups: [
    {
      title: "Burgers",
      slug: "chez-pickle-christmas-burgers",
      items: [
        {
          name: "The Cheek Of It",
          price: "16.50",
          description:
            "Single aged beef patty. Red wine braised sticky beef cheek, pancetta and chilli jam, horseradish beef fat aioli, parsnip crisps, Ogleshield cheese, pickles. Sesame milk bun toasted with beef dripping butter.",
        },
        {
          name: "The Og",
          price: "15",
          description:
            "Two smashed aged beef patties. American cheese, finely sliced iceberg, pickles, Chez burger sauce. Sesame milk bun toasted with smoked Wagyu butter.",
        },
        {
          name: "Cauli’ Cheese Crimbo",
          price: "15",
          description:
            "Cauliflower cheese croquette patty with aged Comte. Port and red onion marmalade, sage and onion seasoned crispy kale. Sesame milk bun toasted in sage infused brown butter.",
        },
      ],
    },
    {
      title: "Fries",
      slug: "chez-pickle-christmas-fries",
      items: [
        {
          name: "Salted fries",
          price: "5",
          description: "Koffmans skin on fries, seasoned with Maldon fine Sicilian salt.",
        },
        {
          name: "Chicken, paprika and tarragon fries",
          price: "6",
          description: "Koffmans skin on fries, chicken, paprika and tarragon seasoning.",
        },
        {
          name: "Seasonal stuffing fries",
          price: "6",
          description: "Koffmans skin on fries, seasonal stuffing seasoning.",
        },
      ],
    },
    {
      title: "Dips",
      slug: "chez-pickle-christmas-dips",
      items: [
        { name: "Chive mayo", price: "1.50" },
        { name: "Truffle mayo", price: "1.50" },
        { name: "Cranberry and habanero ketchup", price: "1.50" },
        { name: "Blue cheese and chive", price: "1.50" },
        { name: "Beef fat horseradish aioli", price: "1.50" },
      ],
    },
    {
      title: "Cake",
      slug: "chez-pickle-christmas-cake",
      items: [
        {
          name: "Warm chocolate and Guinness cake",
          price: "6",
          description: "With whipped pretzel cream and salted caramel.",
        },
      ],
    },
  ],
};

function findChezPickle(events) {
  return (
    events.find((event) => !event.deletedAt && event.slug === "chez-pickle") ||
    events.find((event) => !event.deletedAt && (event.formerSlugs || []).includes("chez-pickle")) ||
    null
  );
}

function findExistingMenu(menus, popupId) {
  return (
    menus.find(
      (menu) =>
        menu.slug === "christmas-menu" ||
        menu.slug === "chez-pickle-christmas" ||
        (String(menu.popupSeriesId || "") === String(popupId) && /christmas/i.test(menu.name || "")),
    ) || null
  );
}

export async function up({ env, d1, processEnv, log, dryRun = false }) {
  const data = await opsDataForMigration({ env, d1, dryRun, log, processEnv });
  const [events, { menus }] = await Promise.all([
    listEvents(data.env, { withDeleted: true }),
    listMenus(data.env),
  ]);

  const chezPickle = findChezPickle(events);
  if (!chezPickle) {
    log("left alone: no event at /whats-on/chez-pickle");
    return { status: "missing" };
  }

  const existing = findExistingMenu(menus, chezPickle.id);
  if (existing) {
    log(
      `Nothing to do: "${existing.name}" (menu ${existing.id}) already exists (${existing.statusLabel}).`,
    );
    return { status: "there", menuId: existing.id, slug: existing.slug };
  }

  if (dryRun) {
    const count = CHRISTMAS_MENU.groups.reduce((sum, group) => sum + group.items.length, 0);
    log(
      `would create "${CHRISTMAS_MENU.name}" (Draft, ${CHRISTMAS_MENU.startsOn}–${CHRISTMAS_MENU.endsOn}, ${count} items) for "${chezPickle.name}"`,
    );
    return { status: "created", dryRun: true, itemCount: count };
  }

  const menu = await createMenu(data.env, {
    name: CHRISTMAS_MENU.name,
    kind: CHRISTMAS_MENU.kind,
    startsOn: CHRISTMAS_MENU.startsOn,
    endsOn: CHRISTMAS_MENU.endsOn,
    days: CHRISTMAS_MENU.days,
    enabled: CHRISTMAS_MENU.enabled,
    popupSeriesId: String(chezPickle.id),
  });
  log(`created "${menu.name}" (menu ${menu.id}, ${menu.statusLabel})`);

  const chapter = await createMenuSection(data.env, {
    title: CHRISTMAS_MENU.chapter.title,
    slug: CHRISTMAS_MENU.chapter.slug,
    subtitle: CHRISTMAS_MENU.chapter.subtitle,
    menuId: menu.id,
  });

  let itemCount = 0;
  for (const groupSpec of CHRISTMAS_MENU.groups) {
    const group = await createMenuSection(data.env, {
      title: groupSpec.title,
      slug: groupSpec.slug,
      subtitle: "",
      parentId: chapter._id,
    });
    for (const itemSpec of groupSpec.items) {
      await createMenuItem(data.env, {
        name: itemSpec.name,
        price: itemSpec.price,
        description: itemSpec.description || "",
        sectionId: group._id,
        placements: [{ channel: "digital", sectionId: group._id }],
      });
      itemCount += 1;
    }
  }

  log(`loaded ${CHRISTMAS_MENU.groups.length} sections and ${itemCount} items into "${menu.name}" (Draft)`);
  return { status: "created", menuId: menu.id, slug: menu.slug, itemCount };
}
