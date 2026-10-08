-- «الحضور الذاتي» for the center's administrators: the system role `admin` («مدير المركز») gets kiosk:checkin, so an
-- administrator sees the menu link and can open /kiosk (to try it, or to run the door device under their account) like
-- the owner. New centers get it from SEEDED_ROLES (the seed runs after the migrations: this UPDATE then finds no
-- roles). Only the system role is touched (a center's own roles stay as they are); appended once, so a second run
-- changes nothing. An administrator holds many other permissions, so isKioskOnly never locks them to /kiosk.
UPDATE "roles" SET "permissions" = "permissions" || ARRAY['kiosk:checkin']::text[]
WHERE "key" = 'admin' AND "is_system" AND NOT ('kiosk:checkin' = ANY ("permissions"));
