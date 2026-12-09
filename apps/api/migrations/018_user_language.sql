-- Each person's chosen language for the interface, kept with them rather than the browser so it follows them to
-- any device (19.2). Null until they choose, when the web app goes by the browser's language (19.3).
ALTER TABLE app.users ADD COLUMN language text;
