-- Containment display is now on by default (3.8). Saving an organisation's diagram defaults stored every
-- setting, so this false was never chosen, and there is no control for it there. Without it, the default applies.
-- Existing diagrams keep their own settings (15.3).
UPDATE app.organisations SET diagram_defaults = diagram_defaults - 'showContainment';
