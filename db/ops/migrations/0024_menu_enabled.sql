-- Menu draft / live state (#popup-date-menus): 1 = enabled on website, 0 = draft (hidden).
ALTER TABLE menus ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1;
